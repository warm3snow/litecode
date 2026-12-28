import type { ServerWebSocket } from 'bun';
import type { EventBus } from './bus';
import { detectProviders } from './providers';
import type { Runner, RunnerEvent } from './runner';
import { NotFoundError, Store, ValidationError } from './store';
import { VERSION } from './version';

export interface ServerOptions {
  store: Store;
  runner: Runner;
  bus: EventBus<RunnerEvent>;
  token: string;
  port?: number;
  version?: string;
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

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Litecode-Token, Authorization',
    'Access-Control-Max-Age': '86400',
  };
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
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError('请求体不是有效的 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('请求体必须是 JSON 对象');
  }
  return parsed as Body;
}

function optionalString(body: Body, key: string): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`${key} 必须是字符串`);
  return value;
}

function optionalBoolean(body: Body, key: string): boolean | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new ValidationError(`${key} 必须是布尔值`);
  return value;
}

function optionalArgs(body: Body, key: string): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ValidationError(`${key} 必须是字符串数组`);
  }
  return value;
}

function optionalNullableString(body: Body, key: string): string | null | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${key} 必须是字符串或 null`);
  return value;
}

function errorResponse(err: unknown): Response {
  if (err instanceof ValidationError) return json({ error: err.message }, 400);
  if (err instanceof NotFoundError) return json({ error: err.message }, 404);
  const message = err instanceof Error ? err.message : String(err);
  console.error('[server] unexpected error:', err);
  return json({ error: message || '服务器内部错误' }, 500);
}

export function startServer(options: ServerOptions): ServerHandle {
  const { store, runner, bus, token } = options;
  const version = options.version ?? VERSION;
  const sockets = new Set<Socket>();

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

  const unsubscribe = bus.subscribe((event) => broadcast(event as unknown as Record<string, unknown>));

  async function maybeAutoStart(issueId: string): Promise<void> {
    try {
      await runner.start(issueId);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof NotFoundError) {
        store.addComment(issueId, {
          author_type: 'system',
          author_name: 'Litecode',
          body: `自动运行未能启动：${err.message}`,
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

    if (method === 'GET' && path === '/api/bootstrap') {
      return json({
        version,
        providers: detectProviders(),
        projects: store.listProjects(),
        agents: store.listAgents(),
        issues: store.listIssues(),
      });
    }

    if (method === 'GET' && path === '/api/providers') {
      return json(detectProviders());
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
        });
        broadcast({ type: 'agent.updated' });
        return json(agent, 201);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    let match = path.match(/^\/api\/agents\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const agent = store.getAgent(id);
        if (!agent) throw new NotFoundError('Agent 不存在');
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
        });
        broadcast({ type: 'agent.updated' });
        return json(agent);
      }
      if (method === 'DELETE') {
        const existing = store.getAgent(id);
        if (!existing) throw new NotFoundError('Agent 不存在');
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
        });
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
        if (!project) throw new NotFoundError('项目不存在');
        return json(project);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const project = store.updateProject(id, {
          name: optionalString(body, 'name'),
          key: optionalString(body, 'key'),
          description: optionalString(body, 'description'),
          repo_path: optionalString(body, 'repo_path'),
        });
        broadcast({ type: 'project.updated' });
        return json(project);
      }
      if (method === 'DELETE') {
        const existing = store.getProject(id);
        if (!existing) throw new NotFoundError('项目不存在');
        for (const issue of store.listIssues({ project_id: id })) cancelActiveForIssue(issue.id);
        store.deleteProject(id);
        broadcast({ type: 'project.updated' });
        return json({ ok: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- issues ---------- */
    if (path === '/api/issues') {
      if (method === 'GET') {
        return json(
          store.listIssues({
            project_id: url.searchParams.get('project_id') ?? undefined,
            status: url.searchParams.get('status') ?? undefined,
            assignee_agent_id: url.searchParams.get('assignee_agent_id') ?? undefined,
          }),
        );
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const assignee = optionalNullableString(body, 'assignee_agent_id');
        const issue = store.createIssue({
          project_id: String(body.project_id ?? ''),
          title: String(body.title ?? ''),
          description: optionalString(body, 'description'),
          status: optionalString(body, 'status'),
          priority: optionalString(body, 'priority'),
          assignee_agent_id: assignee,
        });
        const shouldStart =
          body.auto_start !== false &&
          Boolean(issue.assignee_agent_id) &&
          (issue.status === 'todo' || issue.status === 'in_progress');
        if (shouldStart) await maybeAutoStart(issue.id);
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
        if (!issue) throw new NotFoundError('Issue 不存在');
        return json(issue);
      }
      if (method === 'PATCH') {
        const body = await readBody(req);
        const before = store.getIssue(id);
        if (!before) throw new NotFoundError('Issue 不存在');
        const issue = store.updateIssue(id, {
          project_id: optionalString(body, 'project_id'),
          title: optionalString(body, 'title'),
          description: optionalString(body, 'description'),
          status: optionalString(body, 'status'),
          priority: optionalString(body, 'priority'),
          assignee_agent_id: optionalNullableString(body, 'assignee_agent_id'),
        });
        const statusStarts =
          body.status !== undefined &&
          body.status !== before.status &&
          (body.status === 'todo' || body.status === 'in_progress');
        const assigneeStarts =
          body.assignee_agent_id !== undefined &&
          body.assignee_agent_id !== before.assignee_agent_id &&
          Boolean(body.assignee_agent_id);
        if (
          body.auto_start !== false &&
          (statusStarts || assigneeStarts) &&
          issue.assignee_agent_id &&
          !store.getActiveRun(id)
        ) {
          await maybeAutoStart(id);
        }
        broadcast({ type: 'issue.updated', issueId: id });
        return json(store.getIssue(id));
      }
      if (method === 'DELETE') {
        const existing = store.getIssue(id);
        if (!existing) throw new NotFoundError('Issue 不存在');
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
        const comment = store.addComment(id, {
          author_type: 'user',
          author_name: 'You',
          body: String(body.body ?? ''),
        });
        broadcast({ type: 'issue.updated', issueId: id });
        return json(comment, 201);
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
        if (!store.getIssue(id)) throw new NotFoundError('Issue 不存在');
        const canceled = runner.cancelIssue(id);
        if (!canceled) throw new ValidationError('该 Issue 当前没有运行中的 Agent');
        return json({ canceled: true });
      }
      return json({ error: 'method not allowed' }, 405);
    }

    /* ---------- runs ---------- */
    match = path.match(/^\/api\/runs\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        const detail = store.getRunDetail(id);
        if (!detail) throw new NotFoundError('Run 不存在');
        return json(detail);
      }
      return json({ error: 'method not allowed' }, 405);
    }
    match = path.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === 'GET') {
        if (!store.getRun(id)) throw new NotFoundError('Run 不存在');
        const after = Number(url.searchParams.get('after') ?? '0') || 0;
        return json(store.listRunEvents(id, after));
      }
      return json({ error: 'method not allowed' }, 405);
    }

    return json({ error: 'not found' }, 404);
  }

  const server = Bun.serve<Record<string, never>, never>({
    hostname: '127.0.0.1',
    port: options.port ?? 0,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === '/ws') {
        const provided = url.searchParams.get('token') ?? '';
        if (!safeEqual(provided, token)) return json({ error: 'unauthorized' }, 401);
        if (srv.upgrade(req, { data: {} })) return;
        return json({ error: 'upgrade failed' }, 400);
      }

      if (req.method.toUpperCase() === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders() });
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        return json({ status: 'ok', version });
      }

      if (!url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
      if (!hasValidToken(req, token)) return json({ error: 'unauthorized' }, 401);

      try {
        return await handleApi(req, url);
      } catch (err) {
        return errorResponse(err);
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
