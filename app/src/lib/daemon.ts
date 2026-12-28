import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Agent, Bootstrap, Comment, DaemonInfo, Issue, IssueDetail, Project, Run, RunDetail, RunEvent, WSMessage } from './types';

function devFallbackInfo(): DaemonInfo | null {
  const params = new URLSearchParams(window.location.search);
  const url = params.get('daemon');
  const token = params.get('token');
  if (!url || !token) return null;
  const ws = url.replace(/^http/i, 'ws').replace(/\/$/, '');
  return {
    url: url.replace(/\/$/, ''),
    wsUrl: `${ws}/ws?token=${encodeURIComponent(token)}`,
    port: Number(new URL(url).port || 0),
    token,
    version: 'dev',
    dataDir: '',
  };
}

async function readDaemonInfo(): Promise<DaemonInfo | null> {
  try {
    const info = await invoke<DaemonInfo | null>('daemon_info');
    if (info) return info;
  } catch {
    /* not running inside Tauri (e.g. vite preview with dev query params) */
  }
  return devFallbackInfo();
}

/**
 * Resolve the daemon connection: try invoke once, subscribe to Tauri events, then check invoke again
 * to close the race where the daemon becomes ready before the listener is attached.
 */
export async function waitForDaemon(
  onReady: (info: DaemonInfo) => void,
  onError: (message: string) => void,
): Promise<() => void> {
  let disposed = false;
  const unlisteners: UnlistenFn[] = [];

  const initial = await readDaemonInfo();
  if (initial && !disposed) onReady(initial);

  try {
    const unReady = await listen<DaemonInfo>('daemon-ready', (event) => {
      if (!disposed) onReady(event.payload);
    });
    unlisteners.push(unReady);
    const unError = await listen<string>('daemon-error', (event) => {
      if (!disposed) onError(event.payload);
    });
    unlisteners.push(unError);
  } catch {
    /* browser dev mode without Tauri events */
  }

  const afterListen = await readDaemonInfo();
  if (afterListen && !disposed) onReady(afterListen);

  return () => {
    disposed = true;
    for (const unlisten of unlisteners) unlisten();
  };
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
}

export class DaemonClient {
  constructor(readonly info: DaemonInfo) {}

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { 'X-Litecode-Token': this.info.token };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    let res: Response;
    try {
      res = await fetch(`${this.info.url}${path}`, { method: options.method ?? 'GET', headers, body });
    } catch {
      throw new Error('无法连接本地 daemon，请确认应用已重新启动');
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const message =
        data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `请求失败 (${res.status})`;
      throw new Error(message);
    }
    return data as T;
  }

  bootstrap(): Promise<Bootstrap> {
    return this.request<Bootstrap>('/api/bootstrap');
  }

  getIssue(id: string): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(id)}`);
  }

  getRun(id: string): Promise<RunDetail> {
    return this.request<RunDetail>(`/api/runs/${encodeURIComponent(id)}`);
  }

  createProject(input: { name: string; key?: string; description?: string; repo_path?: string }): Promise<Project> {
    return this.request<Project>('/api/projects', { method: 'POST', body: input });
  }

  updateProject(id: string, input: Partial<{ name: string; key: string; description: string; repo_path: string }>): Promise<Project> {
    return this.request<Project>(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteProject(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  createAgent(input: {
    name: string;
    provider: string;
    model?: string;
    command?: string;
    args?: string[];
    description?: string;
    auto_approve?: boolean;
  }): Promise<Agent> {
    return this.request<Agent>('/api/agents', { method: 'POST', body: input });
  }

  updateAgent(
    id: string,
    input: Partial<{
      name: string;
      provider: string;
      model: string;
      command: string;
      args: string[];
      description: string;
      auto_approve: boolean;
    }>,
  ): Promise<Agent> {
    return this.request<Agent>(`/api/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteAgent(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  createIssue(input: {
    project_id: string;
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    assignee_agent_id?: string | null;
    auto_start?: boolean;
  }): Promise<IssueDetail> {
    return this.request<IssueDetail>('/api/issues', { method: 'POST', body: input });
  }

  updateIssue(
    id: string,
    input: Partial<{
      project_id: string;
      title: string;
      description: string;
      status: string;
      priority: string;
      assignee_agent_id: string | null;
      auto_start: boolean;
    }>,
  ): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteIssue(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/issues/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  addComment(issueId: string, body: string): Promise<Comment> {
    return this.request<Comment>(`/api/issues/${encodeURIComponent(issueId)}/comments`, {
      method: 'POST',
      body: { body },
    });
  }

  startRun(issueId: string, agentId?: string): Promise<Run> {
    return this.request<Run>(`/api/issues/${encodeURIComponent(issueId)}/run`, {
      method: 'POST',
      body: agentId ? { agent_id: agentId } : {},
    });
  }

  cancelRun(issueId: string): Promise<{ canceled: boolean }> {
    return this.request(`/api/issues/${encodeURIComponent(issueId)}/cancel`, { method: 'POST', body: {} });
  }

  connect(onMessage: (message: WSMessage) => void, onStatus: (connected: boolean) => void): () => void {
    let socket: WebSocket | null = null;
    let closedByUser = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const open = () => {
      if (closedByUser) return;
      try {
        socket = new WebSocket(this.info.wsUrl);
      } catch {
        scheduleRetry();
        return;
      }
      socket.onopen = () => {
        attempt = 0;
        onStatus(true);
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as WSMessage;
          onMessage(message);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        onStatus(false);
        scheduleRetry();
      };
      socket.onerror = () => {
        try {
          socket?.close();
        } catch {
          /* ignore */
        }
      };
    };

    const scheduleRetry = () => {
      if (closedByUser) return;
      if (retryTimer) clearTimeout(retryTimer);
      const delay = Math.min(3000, 300 * 2 ** attempt);
      attempt++;
      retryTimer = setTimeout(open, delay);
    };

    open();

    return () => {
      closedByUser = true;
      if (retryTimer) clearTimeout(retryTimer);
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
    };
  }
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function openLocalPath(path: string): Promise<void> {
  if (!isTauri()) {
    window.open(`file://${path}`, '_blank');
    return;
  }
  await invoke('open_path', { path });
}

export async function pickDirectory(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ directory: true, multiple: false, title: '选择项目工作目录' });
  return typeof result === 'string' ? result : null;
}
