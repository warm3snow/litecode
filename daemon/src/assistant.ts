import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { augmentedEnv } from './bin-path';
import { scheduleSummary } from './automation-schedule';
import { NotFoundError, ValidationError, type Store } from './store';
import { buildInvocation, parserFor, type Invocation } from './providers';
import { runAcpTurn } from './providers/acp';
import { buildControlResponseLine, parseControlRequestLine } from './providers/parse';
import type { AgentEvent } from './providers/types';
import type { RunnerEvent } from './runner';
import { materializeSkills } from './skills';
import {
  DEFAULT_ASSISTANT_SOUL,
  type Agent,
  type AssistantConversationDetail,
  type AssistantMessage,
  type AssistantQueueItem,
  type AssistantQueueMode,
  type AssistantSendResult,
  type AssistantSettings,
  type Automation,
  type Project,
  type SkillDetail,
} from './types';

interface CancellableReader {
  cancel(reason?: unknown): Promise<void>;
}

interface StdinSink {
  write(chunk: string): number;
  flush(): number | Promise<number>;
  end(): number | Promise<number>;
}

interface ActiveTurn {
  canceled: boolean;
  proc?: Bun.Subprocess;
  readers: Set<CancellableReader>;
  timer?: ReturnType<typeof setTimeout>;
  promise: Promise<void>;
}

export interface AssistantServiceOptions {
  store: Store;
  workspaceRoot: string;
  skillsRoot?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  onEvent?: (event: RunnerEvent) => void;
}

export interface ParsedAssistantDirectives {
  cleanedContent: string;
  automations: unknown[];
  memories: string[];
  errors: string[];
}

const MAX_ASSISTANT_CONTENT_CHARS = 80_000;
const STREAM_FLUSH_INTERVAL_MS = 120;
const MAX_ASSISTANT_QUEUE = 5;

function directiveBlocks(content: string): { cleaned: string; blocks: Array<{ tag: string; body: string }> } {
  const blocks: Array<{ tag: string; body: string }> = [];
  const cleaned = content
    .replace(/```litecode-(automation|memory)[^\n]*\n([\s\S]*?)```/g, (_match, tag: string, body: string) => {
      blocks.push({ tag, body });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { cleaned, blocks };
}

export function parseAssistantDirectives(content: string): ParsedAssistantDirectives {
  const { cleaned, blocks } = directiveBlocks(content);
  const automations: unknown[] = [];
  const memories: string[] = [];
  const errors: string[] = [];
  for (const block of blocks) {
    const raw = block.body.trim();
    if (!raw) continue;
    if (block.tag === 'memory') {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed === 'string' && parsed.trim()) {
          memories.push(parsed.trim());
        } else if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          typeof (parsed as { content?: unknown }).content === 'string' &&
          (parsed as { content: string }).content.trim()
        ) {
          memories.push((parsed as { content: string }).content.trim());
        } else {
          errors.push('Memory directive did not include content');
        }
      } catch {
        if (raw) memories.push(raw);
      }
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) automations.push(...parsed);
      else automations.push(parsed);
    } catch (err) {
      errors.push(`Invalid automation directive: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { cleanedContent: cleaned, automations, memories, errors };
}

function stringField(source: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function booleanField(source: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'boolean') return value;
  }
  return undefined;
}

function formatList(items: string[]): string {
  return items.length ? items.map((item) => `- ${item}`).join('\n') : '(none)';
}

function contextBlock(input: {
  store: Store;
  agent: Agent;
  settings: AssistantSettings;
  projects: Project[];
  agents: Agent[];
  automations: Automation[];
}): string {
  const { agent, settings, projects, agents, automations } = input;
  const now = new Date();
  const offsetMinutes = -now.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const offsetHours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, '0');
  const offsetMins = String(Math.abs(offsetMinutes) % 60).padStart(2, '0');
  const defaultAgent = input.store.getDefaultAgent();
  const effectiveAgent = settings.agent_id ? agent : defaultAgent ?? agent;
  return [
    `## Current time`,
    `${now.toISOString()} (local timezone UTC${sign}${offsetHours}:${offsetMins})`,
    '',
    '## Projects',
    formatList(
      projects.map((project) => {
        const workspace = project.repo_path || 'default workspace';
        return `${project.name} (id: ${project.id}, key: ${project.key}, workspace: ${workspace})`;
      }),
    ),
    '',
    '## Agents',
    formatList(
      agents.map((item) => {
        const marks: string[] = [];
        if (item.is_default) marks.push('default');
        if (item.id === effectiveAgent.id) marks.push('assistant');
        return `${item.name} (id: ${item.id}, provider: ${item.provider}${item.model ? `, model: ${item.model}` : ''}${marks.length ? `, ${marks.join(', ')}` : ''})`;
      }),
    ),
    '',
    '## Automations',
    formatList(
      automations.map((automation) => {
        const next = automation.next_run_at ? new Date(automation.next_run_at).toISOString() : 'paused';
        return `${automation.name} (id: ${automation.id}, schedule: ${automation.schedule_type} ${scheduleSummary(automation.schedule_type, automation.schedule_value)}, ${automation.enabled ? 'enabled' : 'paused'}, next: ${next}, project: ${automation.project?.name ?? automation.project_id}, agent: ${automation.agent?.name ?? 'default'})`;
      }),
    ),
  ].join('\n');
}

const DIRECTIVE_INSTRUCTIONS = [
  '## Managing automations',
  'You can create, update, pause, resume, or delete scheduled automations for the user. When the user asks for that, include one fenced code block per action using the exact tag `litecode-automation` and a JSON object:',
  '```litecode-automation',
  '{"action":"create","name":"Daily article","schedule":{"type":"cron","value":"0 9 * * *"},"prompt":"Write and publish today\'s article...","project":"Inbox","agent":"Default"}',
  '```',
  '- action: create | update | delete | pause | resume',
  '- For update, pause, resume, and delete, include "id" or "name" to identify the automation.',
  '- schedule.type: "cron" (5-field cron in local time, e.g. "0 9 * * *" for every day at 09:00), "interval" (value in milliseconds, e.g. "86400000" for daily), or "once" (ISO date/time in the future).',
  '- prompt is the task description that will be given to the Agent when the automation fires.',
  '- project is an optional project id, key, or name; omit it to use the Inbox project.',
  '- agent is an optional agent id or name; omit it to use the default Agent.',
  '- enabled is optional boolean; set false to create a paused automation.',
  'The app executes these blocks automatically after your reply. Do not mention raw JSON in your prose; summarize what you did in natural language.',
  '',
  '## Memory',
  'When the user asks you to remember a durable preference or fact, include:',
  '```litecode-memory',
  '{"content":"The fact or preference to remember"}',
  '```',
  'Use the saved memory when relevant. Do not store secrets or credentials.',
].join('\n');

function buildFullPrompt(input: {
  conversation: AssistantConversationDetail;
  userMessage: AssistantMessage;
  assistantMessage: AssistantMessage;
  settings: AssistantSettings;
  context: string;
  skills: Array<{ name: string; description: string; path: string }>;
}): string {
  const { conversation, userMessage, assistantMessage, settings, context, skills } = input;
  const soul = settings.soul.trim() || DEFAULT_ASSISTANT_SOUL;
  const memory = settings.memory.trim() || '(empty)';
  const history = conversation.messages
    .filter((message) => message.id !== assistantMessage.id)
    .slice(-40)
    .map((message) => `${message.role}: ${message.content.trim() || '(empty)'}`)
    .join('\n');
  return [
    '## Soul',
    soul,
    '',
    '## Memory',
    memory,
    '',
    context,
    '',
    ...(skills.length > 0
      ? [
          '## Skills',
          'When a request matches a skill description, read its SKILL.md first and follow it:',
          ...skills.map((skill) => `- **${skill.name}**${skill.description ? ` — ${skill.description}` : ''} (SKILL.md: ${skill.path})`),
          '',
        ]
      : []),
    DIRECTIVE_INSTRUCTIONS,
    '',
    '## Conversation so far',
    history || `user: ${userMessage.content}`,
    '',
    '## Instructions',
    '- Reply to the latest user message. Be concise and helpful.',
    '- You are running non-interactively; do not ask the user to confirm something you can do directly.',
    '- If you created or changed an automation, the app will show the result after your reply.',
  ].join('\n');
}

function buildResumedPrompt(input: {
  userMessage: AssistantMessage;
  settings: AssistantSettings;
  context: string;
  skills: Array<{ name: string; description: string; path: string }>;
}): string {
  const { userMessage, settings, context, skills } = input;
  const soul = settings.soul.trim() || DEFAULT_ASSISTANT_SOUL;
  const memory = settings.memory.trim() || '(empty)';
  return [
    '## Soul',
    soul,
    '',
    '## Memory',
    memory,
    '',
    context,
    '',
    ...(skills.length > 0
      ? [
          '## Skills',
          ...skills.map((skill) => `- **${skill.name}**${skill.description ? ` — ${skill.description}` : ''} (SKILL.md: ${skill.path})`),
          '',
        ]
      : []),
    DIRECTIVE_INSTRUCTIONS,
    '',
    '## New user message',
    userMessage.content,
    '',
    '## Instructions',
    '- Continue the conversation using the existing session context and reply to the new user message concisely.',
  ].join('\n');
}

export class AssistantService {
  private readonly store: Store;
  private readonly workspaceRoot: string;
  private readonly skillsRoot: string;
  private readonly timeoutMs: number;
  private readonly env: Record<string, string>;
  private readonly onEvent?: (event: RunnerEvent) => void;
  private readonly active = new Map<string, ActiveTurn>();
  private readonly queues = new Map<string, AssistantQueueItem[]>();

  constructor(options: AssistantServiceOptions) {
    this.store = options.store;
    this.workspaceRoot = options.workspaceRoot;
    this.skillsRoot = options.skillsRoot ?? join(options.workspaceRoot, '..', 'assistant-skills');
    this.timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
    this.env = options.env ?? {};
    this.onEvent = options.onEvent;
  }

  private emit(event: RunnerEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      /* listeners must never break assistant turns */
    }
  }

  private emitMessage(conversationId: string, message: AssistantMessage): void {
    this.emit({ type: 'assistant.message', conversationId, message });
  }

  isBusy(conversationId: string): boolean {
    return this.active.has(conversationId);
  }

  queueItems(conversationId: string): AssistantQueueItem[] {
    return [...(this.queues.get(conversationId) ?? [])];
  }

  getConversation(conversationId: string): AssistantConversationDetail | null {
    const detail = this.store.getAssistantConversation(conversationId);
    if (!detail) return null;
    return { ...detail, queue: this.queueItems(conversationId) };
  }

  private broadcastQueue(conversationId: string): void {
    this.emit({
      type: 'assistant.queue',
      conversationId,
      items: this.queueItems(conversationId),
      max: MAX_ASSISTANT_QUEUE,
    });
  }

  removeQueued(conversationId: string, itemId: string): boolean {
    const queue = this.queues.get(conversationId);
    if (!queue?.length) return false;
    const index = queue.findIndex((item) => item.id === itemId);
    if (index < 0) return false;
    queue.splice(index, 1);
    if (!queue.length) this.queues.delete(conversationId);
    this.broadcastQueue(conversationId);
    return true;
  }

  async sendMessage(
    conversationId: string,
    content: string,
    mode?: AssistantQueueMode,
  ): Promise<AssistantSendResult> {
    const conversation = this.store.getAssistantConversation(conversationId);
    if (!conversation) throw new NotFoundError('Conversation not found');
    const text = content.trim();
    if (!text) throw new ValidationError('Message cannot be empty');
    if (this.active.has(conversationId)) {
      if (!mode) throw new ValidationError('The assistant is still responding; wait for it or cancel first');
      return this.enqueue(conversationId, text, mode);
    }
    return this.startTurn(conversationId, text);
  }

  private enqueue(conversationId: string, text: string, mode: AssistantQueueMode): AssistantSendResult {
    const queue = this.queues.get(conversationId) ?? [];
    if (queue.length >= MAX_ASSISTANT_QUEUE) {
      throw new ValidationError(`Queue is full (max ${MAX_ASSISTANT_QUEUE} pending messages)`);
    }
    const item: AssistantQueueItem = {
      id: crypto.randomUUID(),
      mode,
      text,
      created_at: Date.now(),
    };
    queue.push(item);
    this.queues.set(conversationId, queue);
    this.broadcastQueue(conversationId);
    return { queued: true, item, queue: this.queueItems(conversationId) };
  }

  private startTurn(
    conversationId: string,
    text: string,
  ): { userMessage: AssistantMessage; assistantMessage: AssistantMessage } {
    const conversation = this.store.getAssistantConversation(conversationId);
    if (!conversation) throw new NotFoundError('Conversation not found');
    const userMessage = this.store.addAssistantMessage(conversationId, {
      role: 'user',
      content: text,
      status: 'done',
    });
    if (conversation.messages.length === 0 || conversation.title === 'New chat') {
      this.store.updateAssistantConversationTitle(conversationId, text.slice(0, 60));
    }
    const assistantMessage = this.store.addAssistantMessage(conversationId, {
      role: 'assistant',
      content: '',
      status: 'streaming',
    });
    this.emitMessage(conversationId, userMessage);
    this.emitMessage(conversationId, assistantMessage);
    this.emit({ type: 'assistant.updated', conversationId });

    const entry: ActiveTurn = {
      canceled: false,
      readers: new Set(),
      promise: Promise.resolve(),
    };
    this.active.set(conversationId, entry);
    entry.promise = this.execute(conversationId, userMessage, assistantMessage, entry).finally(() => {
      this.active.delete(conversationId);
      this.drainNext(conversationId);
    });
    return { userMessage, assistantMessage };
  }

  private drainNext(conversationId: string): void {
    if (this.active.has(conversationId)) return;
    const queue = this.queues.get(conversationId);
    if (!queue?.length) return;
    let index = queue.findIndex((item) => item.mode === 'steer');
    if (index < 0) index = 0;
    const [item] = queue.splice(index, 1);
    if (!queue.length) this.queues.delete(conversationId);
    this.broadcastQueue(conversationId);
    if (!this.store.getAssistantConversation(conversationId)) return;
    try {
      this.startTurn(conversationId, item.text);
    } catch {
      /* conversation may have been deleted while the queue was draining */
    }
  }

  rewind(conversationId: string, messageId: string): AssistantConversationDetail {
    if (!this.store.getAssistantConversation(conversationId)) throw new NotFoundError('Conversation not found');
    if (this.active.has(conversationId)) {
      throw new ValidationError('Stop the running task before rewinding');
    }
    if (!messageId.trim()) throw new ValidationError('messageId is required');
    if (!this.store.rewindAssistantConversation(conversationId, messageId.trim())) {
      throw new NotFoundError('Message not found; nothing was rewound');
    }
    this.emit({ type: 'assistant.updated', conversationId });
    return this.getConversation(conversationId)!;
  }

  clear(conversationId: string): AssistantConversationDetail {
    if (!this.store.getAssistantConversation(conversationId)) throw new NotFoundError('Conversation not found');
    if (this.active.has(conversationId)) {
      throw new ValidationError('Stop the running task before clearing');
    }
    if (!this.store.clearAssistantConversation(conversationId)) throw new NotFoundError('Conversation not found');
    if (this.queues.delete(conversationId)) this.broadcastQueue(conversationId);
    this.emit({ type: 'assistant.updated', conversationId });
    return this.getConversation(conversationId)!;
  }

  cancel(conversationId: string): boolean {
    const entry = this.active.get(conversationId);
    if (this.queues.delete(conversationId)) this.broadcastQueue(conversationId);
    if (entry) {
      entry.canceled = true;
      this.kill(entry);
      return true;
    }
    const stale = this.store.failStreamingAssistantMessages(conversationId, 'Canceled');
    if (!stale.length) return false;
    for (const message of stale) this.emitMessage(conversationId, message);
    this.emit({ type: 'assistant.updated', conversationId });
    return true;
  }

  cancelAll(): number {
    let count = 0;
    for (const entry of this.active.values()) {
      if (!entry.canceled) {
        entry.canceled = true;
        count++;
      }
      this.kill(entry);
    }
    this.queues.clear();
    return count;
  }

  async waitForIdle(): Promise<void> {
    while (this.active.size > 0) {
      await Promise.all([...this.active.values()].map((entry) => entry.promise.catch(() => {})));
    }
  }

  private kill(entry: ActiveTurn): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    try {
      entry.proc?.kill(9);
    } catch {
      /* already exited */
    }
    for (const reader of entry.readers) {
      reader.cancel().catch(() => {});
    }
  }

  private resolveProjectRef(ref: unknown): string | undefined {
    if (ref === undefined || ref === null || ref === '') return undefined;
    if (typeof ref !== 'string') throw new ValidationError('Project reference must be a string');
    const needle = ref.trim();
    if (!needle) return undefined;
    const projects = this.store.listProjects();
    const found =
      projects.find((project) => project.id === needle) ??
      projects.find((project) => project.key.toUpperCase() === needle.toUpperCase()) ??
      projects.find((project) => project.name.toLowerCase() === needle.toLowerCase());
    if (!found) throw new ValidationError(`Project not found: ${needle}`);
    return found.id;
  }

  private resolveAgentRef(ref: unknown): string | null | undefined {
    if (ref === undefined) return undefined;
    if (ref === null || ref === '') return null;
    if (typeof ref !== 'string') throw new ValidationError('Agent reference must be a string');
    const needle = ref.trim();
    if (!needle) return null;
    if (needle.toLowerCase() === 'default') return null;
    const agents = this.store.listAgents();
    const found =
      agents.find((agent) => agent.id === needle) ??
      agents.find((agent) => agent.name.toLowerCase() === needle.toLowerCase());
    if (!found) throw new ValidationError(`Agent not found: ${needle}`);
    return found.id;
  }

  private findAutomation(ref: unknown): Automation {
    if (typeof ref !== 'string' || !ref.trim()) {
      throw new ValidationError('Automation id or name is required');
    }
    const needle = ref.trim();
    const automations = this.store.listAutomations();
    const found =
      automations.find((automation) => automation.id === needle) ??
      automations.find((automation) => automation.name.toLowerCase() === needle.toLowerCase());
    if (!found) throw new ValidationError(`Automation not found: ${needle}`);
    return found;
  }

  private applyAutomationDirective(raw: unknown): string {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ValidationError('Automation directive must be a JSON object');
    }
    const directive = raw as Record<string, unknown>;
    const action = String(directive.action ?? 'create').trim().toLowerCase();
    const ref = directive.id ?? directive.name;
    if (action === 'create') {
      const name = stringField(directive, 'name');
      if (!name) throw new ValidationError('Automation name is required');
      const prompt = stringField(directive, 'prompt', 'description');
      if (!prompt) throw new ValidationError('Automation prompt is required');
      const schedule =
        directive.schedule && typeof directive.schedule === 'object' && !Array.isArray(directive.schedule)
          ? (directive.schedule as Record<string, unknown>)
          : {};
      const scheduleType = stringField(schedule, 'type') ?? stringField(directive, 'schedule_type');
      const rawValue = schedule.value ?? directive.schedule_value;
      const scheduleValue =
        typeof rawValue === 'number' ? String(rawValue) : typeof rawValue === 'string' ? rawValue : '';
      if (!scheduleType || !scheduleValue) {
        throw new ValidationError('Automation schedule type and value are required');
      }
      const projectId = this.resolveProjectRef(directive.project ?? directive.project_id);
      const agentId = this.resolveAgentRef(directive.agent ?? directive.agent_id) ?? null;
      const enabled = booleanField(directive, 'enabled') ?? true;
      const automation = this.store.createAutomation({
        name,
        prompt,
        schedule_type: scheduleType,
        schedule_value: scheduleValue,
        project_id: projectId,
        agent_id: agentId,
        enabled,
      });
      this.emit({ type: 'automation.updated', automationId: automation.id });
      const next = automation.next_run_at
        ? `next run: ${new Date(automation.next_run_at).toISOString()}`
        : 'paused';
      return `Created automation "${automation.name}" (${scheduleSummary(automation.schedule_type, automation.schedule_value)}, ${next})`;
    }
    if (action === 'delete') {
      const existing = this.findAutomation(ref);
      this.store.deleteAutomation(existing.id);
      this.emit({ type: 'automation.updated', automationId: existing.id });
      return `Deleted automation "${existing.name}"`;
    }
    if (action === 'update' || action === 'pause' || action === 'resume') {
      const existing = this.findAutomation(ref);
      const patch: {
        name?: string;
        prompt?: string;
        schedule_type?: string;
        schedule_value?: string;
        project_id?: string;
        agent_id?: string | null;
        enabled?: boolean;
      } = {};
      const name = stringField(directive, 'name');
      if (name && action === 'update') patch.name = name;
      const prompt = stringField(directive, 'prompt', 'description');
      if (prompt) patch.prompt = prompt;
      const schedule =
        directive.schedule && typeof directive.schedule === 'object' && !Array.isArray(directive.schedule)
          ? (directive.schedule as Record<string, unknown>)
          : {};
      const scheduleType = stringField(schedule, 'type') ?? stringField(directive, 'schedule_type');
      const rawValue = schedule.value ?? directive.schedule_value;
      const scheduleValue =
        typeof rawValue === 'number' ? String(rawValue) : typeof rawValue === 'string' ? rawValue : undefined;
      if (scheduleType) patch.schedule_type = scheduleType;
      if (scheduleValue !== undefined) patch.schedule_value = scheduleValue;
      if (directive.project !== undefined || directive.project_id !== undefined) {
        const projectId = this.resolveProjectRef(directive.project ?? directive.project_id);
        if (projectId) patch.project_id = projectId;
      }
      if (directive.agent !== undefined || directive.agent_id !== undefined) {
        const agentId = this.resolveAgentRef(directive.agent ?? directive.agent_id);
        if (agentId !== undefined) patch.agent_id = agentId;
      }
      if (action === 'pause') patch.enabled = false;
      else if (action === 'resume') patch.enabled = true;
      else if (directive.enabled !== undefined) patch.enabled = booleanField(directive, 'enabled');
      const updated = this.store.updateAutomation(existing.id, patch);
      this.emit({ type: 'automation.updated', automationId: updated.id });
      const state = updated.enabled
        ? updated.next_run_at
          ? `next run: ${new Date(updated.next_run_at).toISOString()}`
          : 'enabled'
        : 'paused';
      return `Updated automation "${updated.name}" (${scheduleSummary(updated.schedule_type, updated.schedule_value)}, ${state})`;
    }
    throw new ValidationError(`Unsupported automation action: ${action}`);
  }

  private applyDirectives(content: string): { content: string; summaries: string[] } {
    const parsed = parseAssistantDirectives(content);
    const summaries: string[] = [...parsed.errors];
    if (parsed.memories.length > 0) {
      const settings = this.store.getAssistantSettings();
      const existing = settings.memory.trim();
      const additions = parsed.memories.map((item) => `- ${item.replace(/\s+/g, ' ').trim()}`).filter((item) => item.length > 2);
      if (additions.length > 0) {
        const next = [existing, ...additions].filter(Boolean).join('\n');
        this.store.updateAssistantSettings({ memory: next });
        summaries.push(`Saved to memory (${additions.length} item${additions.length === 1 ? '' : 's'})`);
        this.emit({ type: 'assistant.settings.updated' });
      }
    }
    for (const directive of parsed.automations) {
      try {
        summaries.push(this.applyAutomationDirective(directive));
      } catch (err) {
        summaries.push(`Automation action failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { content: parsed.cleanedContent, summaries };
  }

  private async execute(
    conversationId: string,
    userMessage: AssistantMessage,
    assistantMessage: AssistantMessage,
    entry: ActiveTurn,
  ): Promise<void> {
    let currentContent = '';
    let dirty = false;
    let lastFlush = 0;
    const flush = (force = false): void => {
      if (!dirty && !force) return;
      if (!force && Date.now() - lastFlush < STREAM_FLUSH_INTERVAL_MS) return;
      try {
        const updated = this.store.updateAssistantMessage(assistantMessage.id, { content: currentContent });
        this.emitMessage(conversationId, updated);
      } catch {
        /* store may be closed during shutdown */
      }
      lastFlush = Date.now();
      dirty = false;
    };
    const append = (chunk: string): void => {
      if (!chunk) return;
      currentContent += chunk;
      if (currentContent.length > MAX_ASSISTANT_CONTENT_CHARS) {
        currentContent = `${currentContent.slice(0, MAX_ASSISTANT_CONTENT_CHARS)}\n… (truncated)`;
      }
      dirty = true;
      flush();
    };
    const replace = (text: string): void => {
      currentContent = text;
      dirty = true;
      flush(true);
    };

    let skillDir: string | null = null;
    let resultEvent: AgentEvent | null = null;
    let resultText = '';
    let assistantBreak = false;
    let streamedText = '';
    const stderrLines: string[] = [];
    let errorText = '';
    let exitCode: number | null = null;
    let timedOut = false;
    let status: 'succeeded' | 'failed' | 'canceled' = 'failed';
    let closeStdin: (() => void) | undefined;

    try {
      const settings = this.store.getAssistantSettings();
      const agent = this.store.resolveAssistantAgent();
      if (!agent) {
        const message = this.store.updateAssistantMessage(assistantMessage.id, {
          content: 'No Agent is available. Create an Agent or mark a default Agent in Agents, then try again.',
          status: 'error',
        });
        this.emitMessage(conversationId, message);
        this.emit({ type: 'assistant.updated', conversationId });
        return;
      }
      const invocationAgent: Agent = settings.model.trim() ? { ...agent, model: settings.model.trim() } : agent;
      const conversation = this.store.getAssistantConversation(conversationId);
      if (!conversation) throw new NotFoundError('Conversation not found');
      const boundSkills = invocationAgent.skills
        .map((item) => this.store.getSkill(item.id))
        .filter((skill): skill is SkillDetail => Boolean(skill));
      let skillEntries: Array<{ name: string; description: string; path: string }> = [];
      if (boundSkills.length > 0) {
        const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        skillDir = join(this.skillsRoot, `${conversationId}-${token}`);
        skillEntries = materializeSkills(boundSkills, skillDir).map((skill) => ({
          name: skill.name,
          description: skill.description,
          path: skill.path,
        }));
      }
      const context = contextBlock({
        store: this.store,
        agent: invocationAgent,
        settings,
        projects: this.store.listProjects(),
        agents: this.store.listAgents(),
        automations: this.store.listAutomations(),
      });
      const resumeSessionId = this.store.getAssistantConversationSession(conversationId);
      const prompt = resumeSessionId
        ? buildResumedPrompt({ userMessage, settings, context, skills: skillEntries })
        : buildFullPrompt({
            conversation,
            userMessage,
            assistantMessage,
            settings,
            context,
            skills: skillEntries,
          });

      mkdirSync(this.workspaceRoot, { recursive: true });
      const cwd = this.workspaceRoot;
      const invocation: Invocation = buildInvocation(invocationAgent, {
        cwd,
        prompt,
        customRuntimes: this.store.listCustomRuntimes(),
        resumeSessionId: resumeSessionId ?? undefined,
      });

      if (entry.canceled) {
        status = 'canceled';
        errorText = 'Canceled';
      } else {
        const env: Record<string, string> = {
          ...augmentedEnv(),
          ...this.env,
          ...(invocation.env ?? {}),
          LITECODE_ASSISTANT_CONVERSATION_ID: conversationId,
          LITECODE_AGENT_ID: invocationAgent.id,
        };
        for (const key of invocation.unsetEnv ?? []) delete env[key];

        const processEvent = (event: AgentEvent): void => {
          if (event.session_id) this.store.setAssistantConversationSession(conversationId, event.session_id);
          switch (event.type) {
            case 'result':
              resultEvent = event;
              closeStdin?.();
              if (event.ok === false) {
                errorText = event.content || 'Assistant run failed';
              } else {
                resultText = event.content || '';
                if (event.content && currentContent.trim().length === 0) replace(event.content);
              }
              break;
            case 'text':
              if (event.delta) {
                if (assistantBreak && currentContent) currentContent += '\n\n';
                assistantBreak = false;
                streamedText += event.content;
                append(event.content);
              } else {
                const trimmed = event.content.trim();
                if (
                  trimmed &&
                  streamedText.trim() &&
                  streamedText.replace(/\s+/g, ' ').includes(trimmed.replace(/\s+/g, ' '))
                ) {
                  break;
                }
                assistantBreak = false;
                if (currentContent) currentContent += '\n\n';
                append(event.content);
              }
              break;
            case 'error':
              errorText = event.content;
              break;
            default:
              break;
          }
        };

        if (invocation.acp) {
          if (this.timeoutMs > 0) {
            entry.timer = setTimeout(() => {
              timedOut = true;
              this.kill(entry);
            }, this.timeoutMs);
          }
          await runAcpTurn({
            cmd: invocation.cmd,
            cwd,
            env,
            prompt,
            model: invocation.acp.model,
            autoApprove: invocationAgent.auto_approve,
            resumeSessionId: invocation.acp.resumeSessionId ?? resumeSessionId ?? undefined,
            onSession: (sessionId) => this.store.setAssistantConversationSession(conversationId, sessionId),
            onSpawn: (proc) => {
              entry.proc = proc;
            },
            onEvent: processEvent,
            onStderr: (line) => {
              if (line.trim()) stderrLines.push(line.length > 4000 ? `${line.slice(0, 4000)}…` : line);
            },
          });
          exitCode = 0;
          resultEvent = { type: 'result', ok: true, content: '' };
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = undefined;
          }
        } else {
          const interactiveStdin = invocation.parser === 'claude' && invocation.stdin !== undefined;
          const proc = Bun.spawn({
            cmd: invocation.cmd,
            cwd,
            env,
            stdin: interactiveStdin
              ? 'pipe'
              : invocation.stdin !== undefined
                ? new TextEncoder().encode(invocation.stdin)
                : 'ignore',
            stdout: 'pipe',
            stderr: 'pipe',
          });
          entry.proc = proc;

          const stdinSink = interactiveStdin ? (proc.stdin as unknown as StdinSink) : null;
          let stdinClosed = false;
          const writeStdin = (text: string): void => {
            if (!stdinSink || stdinClosed) return;
            try {
              stdinSink.write(text);
              void Promise.resolve(stdinSink.flush()).catch(() => {});
            } catch {
              /* process already exited */
            }
          };
          closeStdin = (): void => {
            if (!stdinSink || stdinClosed) return;
            stdinClosed = true;
            try {
              void Promise.resolve(stdinSink.end()).catch(() => {});
            } catch {
              /* already closed */
            }
          };
          if (interactiveStdin && invocation.stdin !== undefined) writeStdin(invocation.stdin);

          if (this.timeoutMs > 0) {
            entry.timer = setTimeout(() => {
              timedOut = true;
              this.kill(entry);
            }, this.timeoutMs);
          }

          const parser = parserFor(invocation.parser);
          const onStdout = (line: string): void => {
            if (invocation.parser === 'plain') {
              append(`${line}\n`);
              return;
            }
            if (interactiveStdin) {
              const control = parseControlRequestLine(line);
              if (control) {
                const allowed = invocationAgent.auto_approve;
                const provider = invocationAgent.provider === 'claude' ? 'claude' : 'codebuddy';
                const reason = allowed
                  ? 'Auto-approve tool calls is enabled in Litecode'
                  : 'Auto-approve tool calls is disabled; Litecode runs non-interactively and cannot ask for confirmation';
                const response = buildControlResponseLine(provider, control, allowed, reason);
                writeStdin(`${JSON.stringify(response)}\n`);
                return;
              }
            }
            const events = parser(line);
            if (events.length === 0) {
              if (!line.trim().startsWith('{')) append(`${line}\n`);
              return;
            }
            for (const event of events) processEvent(event);
          };
          const onStderr = (line: string): void => {
            if (line.trim()) stderrLines.push(line.length > 4000 ? `${line.slice(0, 4000)}…` : line);
          };

          await Promise.all([
            this.pump(proc.stdout, entry, onStdout),
            this.pump(proc.stderr, entry, onStderr),
          ]);
          exitCode = await proc.exited;
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = undefined;
          }
        }

        const parsedResult = resultEvent as AgentEvent | null;
        if (entry.canceled) {
          status = 'canceled';
          errorText = 'Canceled';
        } else if (timedOut) {
          status = 'failed';
          errorText = `Assistant timed out after ${Math.round(this.timeoutMs / 1000)}s`;
        } else if (parsedResult && parsedResult.ok === false) {
          status = 'failed';
          errorText = errorText || 'Assistant run failed';
        } else if (errorText) {
          status = 'failed';
        } else if (exitCode !== 0) {
          status = 'failed';
          const tail = stderrLines.filter(Boolean).slice(-1)[0] ?? '';
          errorText = tail
            ? `Agent process exited with code ${exitCode}: ${tail.slice(0, 300)}`
            : `Agent process exited with code ${exitCode}`;
        } else {
          status = 'succeeded';
        }
      }
    } catch (err) {
      status = entry.canceled ? 'canceled' : 'failed';
      errorText = timedOut
        ? `Assistant timed out after ${Math.round(this.timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : String(err);
      if (!errorText) errorText = 'Assistant run failed';
    } finally {
      closeStdin?.();
      if (entry.timer) clearTimeout(entry.timer);
      entry.proc = undefined;
      entry.readers.clear();
      if (skillDir) {
        try {
          rmSync(skillDir, { recursive: true, force: true });
        } catch {
          /* best-effort cleanup */
        }
      }
    }

    try {
      flush(true);
      if (status === 'succeeded') {
        const raw = resultText.trim() || currentContent.trim() || 'Completed (no text output)';
        const applied = this.applyDirectives(raw);
        const display =
          applied.content.trim() ||
          (applied.summaries.length > 0 ? applied.summaries.join('\n') : raw);
        const finished = this.store.updateAssistantMessage(assistantMessage.id, {
          content: display,
          status: 'done',
        });
        this.emitMessage(conversationId, finished);
        if (applied.summaries.length > 0) {
          const systemMessage = this.store.addAssistantMessage(conversationId, {
            role: 'system',
            content: applied.summaries.join('\n'),
            status: 'done',
          });
          this.emitMessage(conversationId, systemMessage);
        }
        this.emit({ type: 'assistant.updated', conversationId });
      } else {
        const finalText = status === 'canceled' ? 'Canceled' : errorText || 'Assistant run failed';
        const failed = this.store.updateAssistantMessage(assistantMessage.id, {
          content: finalText,
          status: 'error',
        });
        this.emitMessage(conversationId, failed);
        this.emit({ type: 'assistant.updated', conversationId });
      }
    } catch (err) {
      console.error('[assistant] finalize failed', err);
    }
  }

  private async pump(
    stream: ReadableStream<Uint8Array> | undefined,
    entry: ActiveTurn,
    onLine: (line: string) => void,
  ): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const cancellable: CancellableReader = reader as unknown as CancellableReader;
    entry.readers.add(cancellable);
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf('\n');
        while (index >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, '');
          buffer = buffer.slice(index + 1);
          if (line.trim()) onLine(line);
          index = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) onLine(buffer.replace(/\r$/, ''));
    } catch {
      /* reader canceled or stream closed */
    } finally {
      entry.readers.delete(cancellable);
      try {
        reader.releaseLock();
      } catch {
        /* already released */
      }
    }
  }
}
