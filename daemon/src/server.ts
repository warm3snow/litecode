import type { ServerWebSocket } from 'bun';
import type { AssistantService } from './assistant';
import type { EventBus } from './bus';
import { listWorkspaceDirectory, readWorkspaceFile, resolveWorkspaceFile, searchWorkspaceFiles } from './files';
import { collectFileDiff, collectProjectChanges, collectTaskChanges, collectTaskFileDiff } from './git';
import { detectAllProvidersAsync, getProviderMeta, getProvidersSnapshot, installProvider, refreshProviderLogin } from './providers';
import type { Scheduler } from './scheduler';
import { discoverLocalSkills, readLocalSkillBundle } from './skills';
import type { Runner, RunnerEvent } from './runner';
import { NotFoundError, Store, ValidationError } from './store';
import { ACTIVE_RUN_STATUSES, type RunEvent } from './types';
import { VERSION } from './version';

export interface ServerOptions {
  store: Store;
  runner: Runner;
  bus: EventBus<RunnerEvent>;
  token: string;
  port?: number;
  version?: string;
  assistant?: AssistantService;
  scheduler?: Scheduler;
}

export interface ServerHandle {
  url: string;
  wsUrl: string;
  port: number;
  stop: () => void;
  broadcast: (event: Record<string, unknown>) => void;
}

type Socket = ServerWebSocket<Record<string, never>>;
type Body = Record<string, unknown>;

const ALLOWED_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'http://127.0.0.1:1420',
  'http://localhost:1420',
]);
const MAX_JSON_BODY_CHARS = 1_000_000;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_MULTIPART_BYTES = 12 * 1024 * 1024;

function corsHeaders(origin?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Litecode-Token, Authorization, Last-Event-ID',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  } else if (!origin) {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

function applyCors(response: Response, origin: string | null): Response {
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function hasValidToken(req: Request, token: string): boolean {
  const header = req.headers.get('x-litecode-token');
  if (header && safeEqual(header, token)) return true;
  const auth = req.headers.get('authorization');
  if (auth?.startsWith('Bearer ') && safeEqual(auth.slice(7), token)) return true;
  return false;
}

async function readBody(req: Request): Promise<Body> {
  const text = await req.text();
  if (text.length > MAX_JSON_BODY_CHARS) throw new ValidationError('Request body is too large');
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError('Request body is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  return parsed as Body;
}

function optionalString(body: Body, key: string): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${key} must be a string`);
  return value;
}

function optionalBoolean(body: Body, key: string): boolean | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new ValidationError(`${key} must be a boolean`);
  return value;
}

function optionalArgs(body: Body, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ValidationError(`${key} must be an array of strings`);
  }
  return value;
}

function optionalNullableString(body: Body, key: string): string | null | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${key} must be a string or null`);
  return value;
}

function errorResponse(err: unknown): Response {
  if (err instanceof ValidationError) return json({ error: err.message }, 400);
  if (err instanceof NotFoundError) return json({ error: err.message }, 404);
  const message = err instanceof Error ? err.message : String(err);
  console.error('[server] unexpected error:', err);
  return json({ error: message || 'Internal server error' }, 500);
}

export function startServer(options: ServerOptions): ServerHandle {
  const { store, runner, bus, token } = options;
  const version = options.version ?? VERSION;
  const sockets = new Set<Socket>();

  const requireAssistant = (): AssistantService => {
    if (!options.assistant) throw new ValidationError('Assistant is not available');
    return options.assistant;
  };
  const requireScheduler = (): Scheduler => {
    if (!options.scheduler) throw new ValidationError('Scheduler is not available');
    return options.scheduler;
  };

  const broadcast = (event: Record<string, unknown>): void => {
    let data: string;
    try {
      data = JSON.stringify(event);
    } catch {
      return;
    }
    for (const socket of sockets) {
      try {
        socket.send(data);
      } catch {
        /* socket closed */
      }
    }
  };

  const sseClosers = new Set<() => void>();

  // Run output events are delivered over SSE so they stream immediately without buffering.
  const unsubscribe = bus.subscribe((event) => {
    if (event.type === 'run.event') return;
    broadcast(event as unknown as Record<string, unknown>);
  });

  function sseHeaders(): Record<string, string> {
    return {
      ...corsHeaders(),
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
  }

  function isTerminalRunStatus(status: string): boolean {
    return !ACTIVE_RUN_STATUSES.includes(status as never);
  }

  function streamRunEvents(req: Request, url: URL, runId: string): Response {
    const headerAfter = Number(req.headers.get('last-event-id') ?? '');
    const queryAfter = Number(url.searchParams.get('after') ?? '');
    // Re-send the last frame on reconnect: streamed text events update in place under the same seq.
    const after = Math.max(0, queryAfter > 0 ? queryAfter : headerAfter > 0 ? headerAfter - 1 : 0);
    const encoder = new TextEncoder();
    let closed = false;
    let unsubscribeSse: () => void = () => {};
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let pendingDone: string | null = null;
    let closeController: (() => void) | null = null;

    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      sseClosers.delete(cleanup);
      if (heartbeat) clearInterval(heartbeat);
      unsubscribeSse();
      req.signal.removeEventListener('abort', cleanup);
      try {
        closeController?.();
      } catch {
        /* already closed */
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        closeController = () => controller.close();
        let enqueue = (chunk: string): void => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };
        const finish = (): void => {
          if (closed) return;
          closeController = null;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
          cleanup();
        };
        let replaying = true;
        const queued: RunEvent[] = [];
        // Streamed events grow in place under the same seq, so every emitted update is forwarded.
        const sendEvent = (event: RunEvent): void => {
          if (event.run_id !== runId) return;
          enqueue(`id: ${event.seq}\nevent: run-event\ndata: ${JSON.stringify(event)}\n\n`);
        };
        const finishWith = (status: string): void => {
          enqueue(`event: done\ndata: ${JSON.stringify({ run_id: runId, status })}\n\n`);
          finish();
        };

        sseClosers.add(cleanup);
        req.signal.addEventListener('abort', cleanup);
        unsubscribeSse = bus.subscribe((event) => {
          if (event.type === 'run.event' && event.runId === runId) {
            if (replaying) queued.push(event.event);
            else sendEvent(event.event);
          } else if (event.type === 'run.updated' && event.runId === runId) {
            if (isTerminalRunStatus(event.run.status)) {
              if (replaying) pendingDone = event.run.status;
              else finishWith(event.run.status);
            }
          }
        });

        heartbeat = setInterval(() => enqueue(': keep-alive\n\n'), 15000);
        enqueue('retry: 1500\n\n');

        // Replay stored events immediately so clients can render history while the run is still live.
        for (const event of store.listRunEvents(runId, after)) sendEvent(event);
        replaying = false;
        for (const event of queued) sendEvent(event);
        queued.length = 0;

        const current = store.getRun(runId);
        if (current && isTerminalRunStatus(current.status)) {
          pendingDone = current.status;
        }
        if (pendingDone) {
          finishWith(pendingDone);
        }
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, { status: 200, headers: sseHeaders() });
  }

  async function maybeAutoStart(issueId: string): Promise<void> {
    try {
      await runner.start(issueId);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof NotFoundError) {
        store.addComment(issueId, {
          author_type: 'system',
          author_name: 'Litecode',
          body: `Auto-run could not start: ${err.message}`,
        });
        broadcast({ type: 'issue.updated', issueId });
        return;
      }
      throw err;
    }
  }

  function cancelActiveForIssue(issueId: string): void {
    try {
      runner.cancelIssue(issueId);
    } catch {
      /* best effort */
    }
  }

  async function handleApi(req: Request, url: URL): Promise<Response> {
    const method = req.method.toUpperCase();
    const path = url.pathname;
    let match: RegExpMatchArray | null;

    if (method === 'GET' && path === '/api/bootstrap') {
      const customRuntimes = store.listCustomRuntimes();
      return json({
        version,
        providers: getProvidersSnapshot(customRuntimes),
        projects: store.listProjects(),
        agents: store.listAgents(),
        issues: store.listIssues(),
        skills: store.listSkills(),
        custom_runtimes: customRuntimes,
        automations: store.listAutomations(),
        assistant_settings: store.getAssistantSettings(),
        assistant_conversations: store.listAssistantConversations(),
      });
    }

    if (method === 'GET' && path === '/api/providers') {
      return json(getProvidersSnapshot(store.listCustomRuntimes()));
    }

    if (method === 'POST' && path === '/api/providers/refresh') {
      const providers = await detectAllProvidersAsync(store.listCustomRuntimes(), true);
      broadcast({ type: 'providers.updated' });
      return json(providers);
    }

    match = path.match(/^\/api\/providers\/([^/]+)\/refresh-login$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const provider = await refreshProviderLogin(id);
        if (!provider) throw new NotFoundError('Agent Runtime not found');
        broadcast({ type: 'providers.updated' });
        return json(provider);
      }
      return json({ error: 'method not allowed' }, 405);
    }

    match = path.match(/^\/api\/providers\/([^/]+)\/install$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        if (id === 'custom' || id.startsWith('custom:')) {
          throw new ValidationError('Only built-in Agent Runtimes support automatic install or update');
        }
        if (!getProviderMeta(id)) throw new NotFoundError('Agent Runtime not found');
        const provider = await installProvider(id);
        broadcast({ type: 'providers.updated' });
        return json(provider);
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- custom runtimes ---------- */
    if (path === '/api/custom-runtimes') {
      if (method === 'GET') return json(store.listCustomRuntimes());
      if (method === 'POST') {
        const body = await readBody(req);
        const runtime = store.createCustomRuntime({
          name: String(body.name ?? ''),
          command: optionalString(body, 'command') ?? '',
          args: optionalArgs(body, 'args'),
          description: optionalString(body, 'description'),
        });
        broadcast({ type: 'providers.updated' });
        return json(runtime, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/custom-runtimes\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'PATCH') {
        const body = await readBody(req);
        const runtime = store.updateCustomRuntime(id, {
          name: optionalString(body, 'name'),
          command: optionalString(body, 'command'),
          args: optionalArgs(body, 'args'),
          description: optionalString(body, 'description'),
        });
        broadcast({ type: 'providers.updated' });
        return json(runtime);
      }
      if (method === 'DELETE') {
        if (!store.deleteCustomRuntime(id)) throw new NotFoundError('Custom runtime not found');
        broadcast({ type: 'providers.updated' });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- attachments ---------- */
    if (path === '/api/attachments') {
      if (method === 'POST') {
        const contentLength = Number(req.headers.get('content-length') ?? '0');
        if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
          return json({ error: 'Image cannot exceed 10 MB' }, 413);
        }
        const form = await req.formData().catch(() => {
          throw new ValidationError('Request body must be multipart/form-data');
        });
        const file = form.get('file');
        if (!file || typeof file === 'string') throw new ValidationError('Missing image file');
        if (file.size > MAX_ATTACHMENT_BYTES) return json({ error: 'Image cannot exceed 10 MB' }, 413);
        const data = new Uint8Array(await file.arrayBuffer());
        const attachment = store.saveAttachment({
          name: file.name || 'screenshot.png',
          mime: file.type || '',
          data,
        });
        return json(attachment, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/attachments\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const found = store.getAttachmentFile(id);
        if (!found) throw new NotFoundError('Attachment not found');
        return new Response(found.data, {
          status: 200,
          headers: {
            'Content-Type': found.attachment.mime,
            'Content-Length': String(found.data.length),
            'Cache-Control': 'private, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- skills ---------- */
    if (path === '/api/skills') {
      if (method === 'GET') return json(store.listSkills());
      if (method === 'POST') {
        const body = await readBody(req);
        const skill = store.createSkill({
          name: String(body.name ?? ''),
          description: optionalString(body, 'description'),
          content: optionalString(body, 'content'),
        });
        return json(skill, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    if (path === '/api/skills/local') {
      if (method === 'GET') return json(discoverLocalSkills());
      return json({ error: 'method not allowed' }, 405);
    }
    if (path === '/api/skills/import') {
      if (method === 'POST') {
        const body = await readBody(req);
        const sourcePath = optionalString(body, 'source_path') ?? '';
        const discovered = discoverLocalSkills().find((item) => item.source_path === sourcePath);
        if (!discovered) throw new ValidationError('Only locally discovered Skill directories can be imported');
        const bundle = readLocalSkillBundle(discovered.source_path);
        if (!bundle) throw new ValidationError('Unable to read SKILL.md from the Skill directory');
        const skill = store.createSkill({
          name: bundle.name,
          description: bundle.description,
          content: bundle.content,
          files: bundle.files,
        });
        return json(skill, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/skills\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const skill = store.getSkill(id);
        if (!skill) throw new NotFoundError('Skill not found');
        return json(skill);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const skill = store.updateSkill(id, {
          name: optionalString(body, 'name'),
          description: optionalString(body, 'description'),
          content: optionalString(body, 'content'),
        });
        return json(skill);
      }
      if (method === 'DELETE') {
        if (!store.deleteSkill(id)) throw new NotFoundError('Skill not found');
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- agents ---------- */
    if (path === '/api/agents') {
      if (method === 'GET') return json(store.listAgents());
      if (method === 'POST') {
        const body = await readBody(req);
        const agent = store.createAgent({
          name: String(body.name ?? ''),
          provider: String(body.provider ?? ''),
          model: optionalString(body, 'model'),
          command: optionalString(body, 'command'),
          args: optionalArgs(body, 'args'),
          description: optionalString(body, 'description'),
          auto_approve: optionalBoolean(body, 'auto_approve'),
          is_default: optionalBoolean(body, 'is_default'),
          skill_ids: optionalArgs(body, 'skill_ids'),
        });
        broadcast({ type: 'agent.updated' });
        return json(agent, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/agents\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const agent = store.getAgent(id);
        if (!agent) throw new NotFoundError('Agent not found');
        return json(agent);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const agent = store.updateAgent(id, {
          name: optionalString(body, 'name'),
          provider: optionalString(body, 'provider'),
          model: optionalString(body, 'model'),
          command: optionalString(body, 'command'),
          args: optionalArgs(body, 'args'),
          description: optionalString(body, 'description'),
          auto_approve: optionalBoolean(body, 'auto_approve'),
          is_default: optionalBoolean(body, 'is_default'),
          skill_ids: optionalArgs(body, 'skill_ids'),
        });
        broadcast({ type: 'agent.updated' });
        return json(agent);
      }
      if (method === 'DELETE') {
        const existing = store.getAgent(id);
        if (!existing) throw new NotFoundError('Agent not found');
        if (existing.current_issue_id) cancelActiveForIssue(existing.current_issue_id);
        store.deleteAgent(id);
        broadcast({ type: 'agent.updated' });
        broadcast({ type: 'project.updated' });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- projects ---------- */
    if (path === '/api/projects') {
      if (method === 'GET') return json(store.listProjects());
      if (method === 'POST') {
        const body = await readBody(req);
        const project = store.createProject({
          name: String(body.name ?? ''),
          key: optionalString(body, 'key') || undefined,
          description: optionalString(body, 'description'),
          repo_path: optionalString(body, 'repo_path'),
          git_enabled: optionalBoolean(body, 'git_enabled'),
        });
        await runner.prepareWorkspace(project.id, project.repo_path, project.git_enabled);
        broadcast({ type: 'project.updated' });
        return json(project, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/projects\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const project = store.getProject(id);
        if (!project) throw new NotFoundError('Project not found');
        return json(project);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const project = store.updateProject(id, {
          name: optionalString(body, 'name'),
          key: optionalString(body, 'key'),
          description: optionalString(body, 'description'),
          repo_path: optionalString(body, 'repo_path'),
          git_enabled: optionalBoolean(body, 'git_enabled'),
        });
        await runner.prepareWorkspace(project.id, project.repo_path, project.git_enabled);
        broadcast({ type: 'project.updated' });
        return json(project);
      }
      if (method === 'DELETE') {
        const existing = store.getProject(id);
        if (!existing) throw new NotFoundError('Project not found');
        for (const issue of store.listIssues({ project_id: id })) cancelActiveForIssue(issue.id);
        store.deleteProject(id);
        broadcast({ type: 'project.updated' });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/projects\/([^/]+)\/changes$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const project = store.getProject(id);
        if (!project) throw new NotFoundError('Project not found');
        return json(await collectProjectChanges(await runner.prepareWorkspace(project.id, project.repo_path, project.git_enabled)));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/projects\/([^/]+)\/changes\/file$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const project = store.getProject(id);
        if (!project) throw new NotFoundError('Project not found');
        const filePath = url.searchParams.get('path') ?? '';
        if (!filePath.trim()) throw new ValidationError('Missing file path');
        return json(await collectFileDiff(await runner.prepareWorkspace(project.id, project.repo_path, project.git_enabled), filePath));
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- automations ---------- */
    if (path === '/api/automations') {
      if (method === 'GET') return json(store.listAutomations());
      if (method === 'POST') {
        const body = await readBody(req);
        const automation = store.createAutomation({
          name: String(body.name ?? ''),
          prompt: String(body.prompt ?? ''),
          schedule_type: String(body.schedule_type ?? ''),
          schedule_value: String(body.schedule_value ?? ''),
          project_id: optionalString(body, 'project_id'),
          agent_id: optionalNullableString(body, 'agent_id'),
          enabled: optionalBoolean(body, 'enabled'),
        });
        broadcast({ type: 'automation.updated', automationId: automation.id });
        return json(automation, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/automations\/([^/]+)\/run$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const issue = await requireScheduler().triggerNow(id);
        broadcast({ type: 'issue.updated', issueId: issue.id });
        return json(issue, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/automations\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const automation = store.getAutomation(id);
        if (!automation) throw new NotFoundError('Automation not found');
        return json(automation);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const automation = store.updateAutomation(id, {
          name: optionalString(body, 'name'),
          prompt: optionalString(body, 'prompt'),
          schedule_type: optionalString(body, 'schedule_type'),
          schedule_value: optionalString(body, 'schedule_value'),
          project_id: optionalString(body, 'project_id'),
          agent_id: optionalNullableString(body, 'agent_id'),
          enabled: optionalBoolean(body, 'enabled'),
        });
        broadcast({ type: 'automation.updated', automationId: automation.id });
        return json(automation);
      }
      if (method === 'DELETE') {
        if (!store.deleteAutomation(id)) throw new NotFoundError('Automation not found');
        broadcast({ type: 'automation.updated', automationId: id });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- assistant ---------- */
    if (path === '/api/assistant/settings') {
      if (method === 'GET') return json(store.getAssistantSettings());
      if (method === 'PATCH') {
        const body = await readBody(req);
        const settings = store.updateAssistantSettings({
          soul: optionalString(body, 'soul'),
          memory: optionalString(body, 'memory'),
          agent_id: optionalNullableString(body, 'agent_id'),
          model: optionalString(body, 'model'),
        });
        broadcast({ type: 'assistant.settings.updated' });
        return json(settings);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    if (path === '/api/assistant/conversations') {
      if (method === 'GET') return json(store.listAssistantConversations());
      if (method === 'POST') {
        const body = await readBody(req);
        const conversation = store.createAssistantConversation(optionalString(body, 'title'));
        broadcast({ type: 'assistant.updated', conversationId: conversation.id });
        return json(conversation, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)\/messages$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const body = await readBody(req);
        const rawMode = body.mode;
        if (rawMode !== undefined && rawMode !== 'steer' && rawMode !== 'queue') {
          throw new ValidationError('mode must be "steer" or "queue"');
        }
        const result = await requireAssistant().sendMessage(
          id,
          String(body.content ?? ''),
          rawMode as 'steer' | 'queue' | undefined,
        );
        return json(result, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)\/cancel$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const canceled = requireAssistant().cancel(id);
        return json({ canceled });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)\/rewind$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const body = await readBody(req);
        const detail = requireAssistant().rewind(id, String(body.messageId ?? ''));
        return json(detail);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)\/clear$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        return json(requireAssistant().clear(id));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)\/queue\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const itemId = decodeURIComponent(match[2]);
      if (method === 'DELETE') {
        const assistant = requireAssistant();
        const removed = assistant.removeQueued(id, itemId);
        return json({ removed, queue: assistant.queueItems(id) });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/assistant\/conversations\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const conversation = options.assistant ? options.assistant.getConversation(id) : store.getAssistantConversation(id);
        if (!conversation) throw new NotFoundError('Conversation not found');
        return json(conversation);
      }
      if (method === 'DELETE') {
        options.assistant?.cancel(id);
        if (!store.deleteAssistantConversation(id)) throw new NotFoundError('Conversation not found');
        broadcast({ type: 'assistant.updated', conversationId: id });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- issues ---------- */
    match = path.match(/^\/api\/issues\/([^/]+)\/changes$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const baseline = store.getIssueGitBaseline(id);
        const firstRunAt = issue.runs.length
          ? Math.min(...issue.runs.map((run) => run.created_at))
          : issue.created_at;
        return json(
          await collectTaskChanges(await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled), {
            baseCommit: baseline?.captured ? baseline.baseCommit ?? '' : null,
            baseUntracked: baseline?.captured ? baseline.untracked : null,
            startedAt: firstRunAt,
          }),
        );
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/changes\/file$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const filePath = url.searchParams.get('path') ?? '';
        if (!filePath.trim()) throw new ValidationError('Missing file path');
        const baseline = store.getIssueGitBaseline(id);
        const firstRunAt = issue.runs.length
          ? Math.min(...issue.runs.map((run) => run.created_at))
          : issue.created_at;
        return json(
          await collectTaskFileDiff(await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled), filePath, {
            baseCommit: baseline?.captured ? baseline.baseCommit ?? '' : null,
            baseUntracked: baseline?.captured ? baseline.untracked : null,
            startedAt: firstRunAt,
          }),
        );
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/files\/raw$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const filePath = url.searchParams.get('path') ?? '';
        if (!filePath.trim()) throw new ValidationError('Missing file path');
        const workspaceDir = await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled);
        const resolved = await resolveWorkspaceFile(workspaceDir, filePath);
        if (!resolved.ok) return json({ error: resolved.message }, resolved.status);
        return new Response(Bun.file(resolved.abs), {
          headers: {
            ...corsHeaders(),
            'Content-Type': resolved.mime,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/files\/search$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const query = url.searchParams.get('q') ?? '';
        const workspaceDir = await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled);
        return json(await searchWorkspaceFiles(workspaceDir, query));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/files\/content$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const filePath = url.searchParams.get('path') ?? '';
        if (!filePath.trim()) throw new ValidationError('Missing file path');
        const workspaceDir = await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled);
        return json(await readWorkspaceFile(workspaceDir, filePath));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/files$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        const dirPath = url.searchParams.get('path') ?? '';
        const workspaceDir = await runner.prepareWorkspace(issue.project.id, issue.project.repo_path, issue.project.git_enabled);
        return json(await listWorkspaceDirectory(workspaceDir, dirPath));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    if (path === '/api/issues') {
      if (method === 'GET') {
        return json(
          store.listIssues({
            project_id: url.searchParams.get('project_id') ?? undefined,
            status: url.searchParams.get('status') ?? undefined,
            assignee_agent_id: url.searchParams.get('assignee_agent_id') ?? undefined,
            automation_id: url.searchParams.get('automation_id') ?? undefined,
          }),
        );
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const assignee = optionalNullableString(body, 'assignee_agent_id');
        const status = optionalString(body, 'status');
        const autoStart = optionalBoolean(body, 'auto_start') ?? false;
        const autoRun = optionalBoolean(body, 'auto_run') ?? false;
        if (autoStart) {
          if ((status ?? 'todo') !== 'todo') {
            throw new ValidationError('Only tasks in To Do can start running immediately after creation');
          }
          if (!assignee) {
            throw new ValidationError('Assign an Agent to the task before choosing to start immediately');
          }
        }
        const issue = store.createIssue({
          project_id: String(body.project_id ?? ''),
          title: String(body.title ?? ''),
          description: optionalString(body, 'description'),
          status,
          priority: optionalString(body, 'priority'),
          assignee_agent_id: assignee,
          auto_run: autoRun,
        });
        if (autoStart || (autoRun && (status ?? 'todo') === 'todo' && Boolean(assignee))) {
          await maybeAutoStart(issue.id);
        }
        broadcast({ type: 'issue.updated', issueId: issue.id });
        return json(store.getIssue(issue.id), 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const issue = store.getIssue(id);
        if (!issue) throw new NotFoundError('Task not found');
        return json(issue);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const before = store.getIssue(id);
        if (!before) throw new NotFoundError('Task not found');
        const autoRunPatch = optionalBoolean(body, 'auto_run');
        store.updateIssue(id, {
          project_id: optionalString(body, 'project_id'),
          title: optionalString(body, 'title'),
          description: optionalString(body, 'description'),
          status: optionalString(body, 'status'),
          priority: optionalString(body, 'priority'),
          assignee_agent_id: optionalNullableString(body, 'assignee_agent_id'),
          auto_run: autoRunPatch,
        });
        const updated = store.getIssue(id)!;
        const enteringTodo = before.status !== 'todo' && updated.status === 'todo';
        const assigneeAdded =
          !before.assignee_agent_id && Boolean(updated.assignee_agent_id) && before.assignee_agent_id !== updated.assignee_agent_id;
        const autoRunEnabled = autoRunPatch === true && !before.auto_run;
        const shouldAutoStart =
          updated.auto_run &&
          updated.status === 'todo' &&
          Boolean(updated.assignee_agent_id) &&
          !updated.active_run &&
          (enteringTodo || assigneeAdded || autoRunEnabled);
        if (shouldAutoStart) await maybeAutoStart(id);
        broadcast({ type: 'issue.updated', issueId: id });
        return json(store.getIssue(id));
      }
      if (method === 'DELETE') {
        const existing = store.getIssue(id);
        if (!existing) throw new NotFoundError('Task not found');
        cancelActiveForIssue(id);
        store.deleteIssue(id);
        broadcast({ type: 'issue.updated', issueId: id });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/comments$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const body = await readBody(req);
        const before = store.getIssue(id);
        if (!before) throw new NotFoundError('Task not found');
        const comment = store.addComment(id, {
          author_type: 'user',
          author_name: 'You',
          body: String(body.body ?? ''),
          attachment_ids: optionalArgs(body, 'attachment_ids'),
        });
        let shouldAutoStart = false;
        if (before.status === 'in_review') {
          // Sending feedback from review moves the task back to To Do.
          store.updateIssue(id, { status: 'todo' }, 'manual');
          shouldAutoStart = Boolean(before.auto_run && before.assignee_agent_id);
        }
        if (before.active_run || before.status === 'in_progress') {
          // Feedback sent while the Agent is working is queued for the next run.
          store.queueComment(id, comment.id);
        } else if (shouldAutoStart) {
          const current = store.getIssue(id);
          if (current?.active_run) {
            store.queueComment(id, comment.id);
          } else {
            await maybeAutoStart(id);
          }
        }
        broadcast({ type: 'issue.updated', issueId: id });
        return json(comment, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/comments\/([^/]+)$/);
    if (match) {
      const issueId = decodeURIComponent(match[1]);
      const commentId = decodeURIComponent(match[2]);
      if (method === 'PATCH') {
        const body = await readBody(req);
        const comment = store.updateComment(issueId, commentId, String(body.body ?? ''));
        broadcast({ type: 'issue.updated', issueId });
        return json(comment);
      }
      if (method === 'DELETE') {
        store.deleteComment(issueId, commentId);
        broadcast({ type: 'issue.updated', issueId });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/run$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const body = await readBody(req);
        const agentId = optionalString(body, 'agent_id');
        const run = await runner.start(id, agentId || undefined);
        return json(run, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/cancel$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        if (!store.getIssue(id)) throw new NotFoundError('Task not found');
        const canceled = runner.cancelIssue(id);
        if (!canceled) throw new ValidationError('This task has no running Agent');
        return json({ canceled: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/cancel-task$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        if (!store.getIssue(id)) throw new NotFoundError('Task not found');
        cancelActiveForIssue(id);
        const updated = store.cancelIssue(id);
        broadcast({ type: 'issue.updated', issueId: id });
        return json(updated);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/uncancel$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const updated = store.uncancelIssue(id);
        broadcast({ type: 'issue.updated', issueId: id });
        return json(updated);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/accept$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        store.acceptIssue(id);
        broadcast({ type: 'issue.updated', issueId: id });
        return json(store.getIssue(id));
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/issues\/([^/]+)\/reject$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'POST') {
        const body = await readBody(req);
        const rejected = store.rejectIssue(id, optionalString(body, 'comment'), optionalArgs(body, 'attachment_ids') ?? []);
        if (rejected.auto_run && rejected.assignee_agent_id) {
          await maybeAutoStart(id);
        }
        broadcast({ type: 'issue.updated', issueId: id });
        return json(store.getIssue(id));
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- runs ---------- */
    match = path.match(/^\/api\/runs\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const detail = store.getRunDetail(id);
        if (!detail) throw new NotFoundError('Run not found');
        return json(detail);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        if (!store.getRun(id)) throw new NotFoundError('Run not found');
        const acceptsSse =
          (req.headers.get('accept') ?? '').toLowerCase().includes('text/event-stream') ||
          url.searchParams.get('stream') === '1';
        if (!acceptsSse) {
          const after = Number(url.searchParams.get('after') ?? '0') || 0;
          return json(store.listRunEvents(id, after));
        }
        return streamRunEvents(req, url, id);
      }
      return json({ error: 'method not allowed' }, 405);
    }

    return json({ error: 'not found' }, 404);
  }

  const server = Bun.serve<Record<string, never>, never>({
    hostname: '127.0.0.1',
    port: options.port ?? 0,
    maxRequestBodySize: MAX_MULTIPART_BYTES,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const origin = req.headers.get('origin');
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return json({ error: 'origin not allowed' }, 403);
      }

      if (url.pathname === '/ws') {
        const provided = url.searchParams.get('token') ?? '';
        if (!safeEqual(provided, token)) return json({ error: 'unauthorized' }, 401);
        if (srv.upgrade(req, { data: {} })) return;
        return json({ error: 'upgrade failed' }, 400);
      }

      if (req.method.toUpperCase() === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(origin) });
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        return json({ status: 'ok', version });
      }

      if (!url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
      const isQueryTokenRead =
        req.method === 'GET' &&
        (/^\/api\/attachments\/[^/]+$/.test(url.pathname) ||
          /^\/api\/issues\/[^/]+\/files\/raw$/.test(url.pathname) ||
          /^\/api\/runs\/[^/]+\/events$/.test(url.pathname));
      const queryToken = url.searchParams.get('token') ?? '';
      if (!hasValidToken(req, token) && !(isQueryTokenRead && queryToken && safeEqual(queryToken, token))) {
        return json({ error: 'unauthorized' }, 401);
      }

      try {
        return applyCors(await handleApi(req, url), origin);
      } catch (err) {
        return applyCors(errorResponse(err), origin);
      }
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        try {
          ws.send(JSON.stringify({ type: 'hello', version }));
        } catch {
          /* ignore */
        }
      },
      message(ws, raw) {
        const text = typeof raw === 'string' ? raw : raw.toString();
        if (text === 'ping' || text === '{"type":"ping"}') {
          try {
            ws.send(JSON.stringify({ type: 'pong' }));
          } catch {
            /* ignore */
          }
        }
      },
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const port = server.port ?? options.port ?? 0;

  return {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`,
    port,
    broadcast,
    stop() {
      unsubscribe();
      for (const close of sseClosers) close();
      sseClosers.clear();
      for (const socket of sockets) {
        try {
          socket.close();
        } catch {
          /* ignore */
        }
      }
      sockets.clear();
      server.stop(true);
    },
  };
}
