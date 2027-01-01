import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  Agent,
  AppUpdateInfo,
  AppUpdateProgress,
  AssistantConversation,
  AssistantConversationDetail,
  AssistantQueueItem,
  AssistantQueueMode,
  AssistantSendResult,
  AssistantSettings,
  Attachment,
  Automation,
  Bootstrap,
  Comment,
  CustomRuntime,
  DaemonInfo,
  GitFileDiff,
  Issue,
  IssueDetail,
  LocalSkill,
  Project,
  ProjectChanges,
  ProviderDetection,
  Run,
  RunDetail,
  RunEvent,
  Skill,
  WSMessage,
  WorkspaceFilePreview,
  WorkspaceListing,
  WorkspaceSearchResult,
} from './types';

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
  timeoutMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 60_000;

function withTimeout(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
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
    const timeout = withTimeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${this.info.url}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body,
        signal: timeout.signal,
      });
    } catch {
      if (timeout.signal.aborted) {
        throw new Error('The local daemon did not respond in time. Please try again.');
      }
      throw new Error('Unable to reach the local daemon. Make sure the app has been restarted.');
    } finally {
      timeout.clear();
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
          : `Request failed (${res.status})`;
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

  runEventsUrl(runId: string, afterSeq = 0): string {
    const after = afterSeq > 0 ? `&after=${afterSeq}` : '';
    return `${this.info.url}/api/runs/${encodeURIComponent(runId)}/events?token=${encodeURIComponent(this.info.token)}${after}`;
  }

  /** Stream run output over standard SSE (EventSource), including replay of existing events. */
  subscribeRunEvents(
    runId: string,
    onEvent: (event: RunEvent) => void,
    onDone?: () => void,
  ): () => void {
    const source = new EventSource(this.runEventsUrl(runId));
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      source.close();
    };
    source.addEventListener('run-event', (message) => {
      try {
        onEvent(JSON.parse(String((message as MessageEvent).data)) as RunEvent);
      } catch {
        /* ignore malformed frames */
      }
    });
    source.addEventListener('done', () => {
      onDone?.();
      close();
    });
    source.onerror = () => {
      // EventSource reconnects automatically; only stop on a fatal close.
      if (source.readyState === 2) close();
    };
    return close;
  }

  createProject(input: { name: string; key?: string; description?: string; repo_path?: string; git_enabled?: boolean }): Promise<Project> {
    return this.request<Project>('/api/projects', { method: 'POST', body: input });
  }

  updateProject(id: string, input: Partial<{ name: string; key: string; description: string; repo_path: string; git_enabled: boolean }>): Promise<Project> {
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
    is_default?: boolean;
    skill_ids?: string[];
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
      is_default: boolean;
      skill_ids: string[];
    }>,
  ): Promise<Agent> {
    return this.request<Agent>(`/api/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteAgent(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  createAutomation(input: {
    name: string;
    prompt: string;
    schedule_type: string;
    schedule_value: string;
    project_id?: string;
    agent_id?: string | null;
    enabled?: boolean;
  }): Promise<Automation> {
    return this.request<Automation>('/api/automations', { method: 'POST', body: input });
  }

  updateAutomation(
    id: string,
    input: Partial<{
      name: string;
      prompt: string;
      schedule_type: string;
      schedule_value: string;
      project_id: string;
      agent_id: string | null;
      enabled: boolean;
    }>,
  ): Promise<Automation> {
    return this.request<Automation>(`/api/automations/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteAutomation(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  runAutomation(id: string): Promise<Issue> {
    return this.request<Issue>(`/api/automations/${encodeURIComponent(id)}/run`, { method: 'POST', body: {} });
  }

  getAssistantSettings(): Promise<AssistantSettings> {
    return this.request<AssistantSettings>('/api/assistant/settings');
  }

  updateAssistantSettings(
    input: Partial<{ soul: string; memory: string; agent_id: string | null; model: string }>,
  ): Promise<AssistantSettings> {
    return this.request<AssistantSettings>('/api/assistant/settings', { method: 'PATCH', body: input });
  }

  createAssistantConversation(title?: string): Promise<AssistantConversation> {
    return this.request<AssistantConversation>('/api/assistant/conversations', {
      method: 'POST',
      body: title ? { title } : {},
    });
  }

  getAssistantConversation(id: string): Promise<AssistantConversationDetail> {
    return this.request<AssistantConversationDetail>(`/api/assistant/conversations/${encodeURIComponent(id)}`);
  }

  deleteAssistantConversation(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/assistant/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  sendAssistantMessage(
    conversationId: string,
    content: string,
    mode?: AssistantQueueMode,
  ): Promise<AssistantSendResult> {
    return this.request<AssistantSendResult>(
      `/api/assistant/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        body: mode ? { content, mode } : { content },
      },
    );
  }

  rewindAssistantConversation(conversationId: string, messageId: string): Promise<AssistantConversationDetail> {
    return this.request<AssistantConversationDetail>(
      `/api/assistant/conversations/${encodeURIComponent(conversationId)}/rewind`,
      { method: 'POST', body: { messageId } },
    );
  }

  clearAssistantConversation(conversationId: string): Promise<AssistantConversationDetail> {
    return this.request<AssistantConversationDetail>(
      `/api/assistant/conversations/${encodeURIComponent(conversationId)}/clear`,
      { method: 'POST', body: {} },
    );
  }

  removeQueuedAssistantMessage(
    conversationId: string,
    itemId: string,
  ): Promise<{ removed: boolean; queue: AssistantQueueItem[] }> {
    return this.request<{ removed: boolean; queue: AssistantQueueItem[] }>(
      `/api/assistant/conversations/${encodeURIComponent(conversationId)}/queue/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' },
    );
  }

  cancelAssistant(conversationId: string): Promise<{ canceled: boolean }> {
    return this.request(`/api/assistant/conversations/${encodeURIComponent(conversationId)}/cancel`, {
      method: 'POST',
      body: {},
    });
  }

  installProvider(id: string): Promise<ProviderDetection> {
    return this.request<ProviderDetection>(`/api/providers/${encodeURIComponent(id)}/install`, {
      method: 'POST',
      body: {},
    });
  }

  refreshProviders(): Promise<ProviderDetection[]> {
    return this.request<ProviderDetection[]>('/api/providers/refresh', {
      method: 'POST',
      body: {},
    });
  }

  refreshProviderLogin(id: string): Promise<ProviderDetection> {
    return this.request<ProviderDetection>(`/api/providers/${encodeURIComponent(id)}/refresh-login`, {
      method: 'POST',
      body: {},
    });
  }

  createCustomRuntime(input: {
    name: string;
    command: string;
    args?: string[];
    description?: string;
  }): Promise<CustomRuntime> {
    return this.request<CustomRuntime>('/api/custom-runtimes', { method: 'POST', body: input });
  }

  updateCustomRuntime(
    id: string,
    input: Partial<{ name: string; command: string; args: string[]; description: string }>,
  ): Promise<CustomRuntime> {
    return this.request<CustomRuntime>(`/api/custom-runtimes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    });
  }

  deleteCustomRuntime(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/custom-runtimes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  listLocalSkills(): Promise<LocalSkill[]> {
    return this.request<LocalSkill[]>('/api/skills/local');
  }

  createSkill(input: { name: string; description?: string; content?: string }): Promise<Skill> {
    return this.request<Skill>('/api/skills', { method: 'POST', body: input });
  }

  updateSkill(id: string, input: Partial<{ name: string; description: string; content: string }>): Promise<Skill> {
    return this.request<Skill>(`/api/skills/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteSkill(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  importSkill(sourcePath: string): Promise<Skill> {
    return this.request<Skill>('/api/skills/import', { method: 'POST', body: { source_path: sourcePath } });
  }

  createIssue(input: {
    project_id: string;
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    assignee_agent_id?: string | null;
    auto_start?: boolean;
    auto_run?: boolean;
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
      auto_run: boolean;
    }>,
  ): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
  }

  deleteIssue(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/issues/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async uploadAttachment(file: File): Promise<Attachment> {
    const form = new FormData();
    form.append('file', file, file.name || 'screenshot.png');
    const timeout = withTimeout(UPLOAD_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${this.info.url}/api/attachments`, {
        method: 'POST',
        headers: { 'X-Litecode-Token': this.info.token },
        body: form,
        signal: timeout.signal,
      });
    } catch {
      if (timeout.signal.aborted) {
        throw new Error('The image upload timed out. Please try again.');
      }
      throw new Error('Unable to reach the local daemon. Make sure the app has been restarted.');
    } finally {
      timeout.clear();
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
          : `Image upload failed (${res.status})`;
      throw new Error(message);
    }
    return data as Attachment;
  }

  attachmentUrl(id: string): string {
    return `${this.info.url}/api/attachments/${encodeURIComponent(id)}?token=${encodeURIComponent(this.info.token)}`;
  }

  getProjectChanges(projectId: string): Promise<ProjectChanges> {
    return this.request<ProjectChanges>(`/api/projects/${encodeURIComponent(projectId)}/changes`);
  }

  getProjectFileDiff(projectId: string, path: string): Promise<GitFileDiff> {
    return this.request<GitFileDiff>(
      `/api/projects/${encodeURIComponent(projectId)}/changes/file?path=${encodeURIComponent(path)}`,
    );
  }

  getIssueChanges(issueId: string): Promise<ProjectChanges> {
    return this.request<ProjectChanges>(`/api/issues/${encodeURIComponent(issueId)}/changes`);
  }

  getIssueFileDiff(issueId: string, path: string): Promise<GitFileDiff> {
    return this.request<GitFileDiff>(
      `/api/issues/${encodeURIComponent(issueId)}/changes/file?path=${encodeURIComponent(path)}`,
    );
  }

  getIssueFiles(issueId: string, path = ''): Promise<WorkspaceListing> {
    const query = path ? `?path=${encodeURIComponent(path)}` : '';
    return this.request<WorkspaceListing>(`/api/issues/${encodeURIComponent(issueId)}/files${query}`);
  }

  searchIssueFiles(issueId: string, query: string): Promise<WorkspaceSearchResult> {
    return this.request<WorkspaceSearchResult>(
      `/api/issues/${encodeURIComponent(issueId)}/files/search?q=${encodeURIComponent(query)}`,
    );
  }

  getIssueFileContent(issueId: string, path: string): Promise<WorkspaceFilePreview> {
    return this.request<WorkspaceFilePreview>(
      `/api/issues/${encodeURIComponent(issueId)}/files/content?path=${encodeURIComponent(path)}`,
    );
  }

  issueFileRawUrl(issueId: string, path: string): string {
    return `${this.info.url}/api/issues/${encodeURIComponent(issueId)}/files/raw?path=${encodeURIComponent(path)}&token=${encodeURIComponent(this.info.token)}`;
  }

  addComment(issueId: string, body: string, attachmentIds: string[] = []): Promise<Comment> {
    return this.request<Comment>(`/api/issues/${encodeURIComponent(issueId)}/comments`, {
      method: 'POST',
      body: { body, attachment_ids: attachmentIds },
    });
  }

  updateComment(issueId: string, commentId: string, body: string): Promise<Comment> {
    return this.request<Comment>(
      `/api/issues/${encodeURIComponent(issueId)}/comments/${encodeURIComponent(commentId)}`,
      { method: 'PATCH', body: { body } },
    );
  }

  deleteComment(issueId: string, commentId: string): Promise<{ ok: boolean }> {
    return this.request(`/api/issues/${encodeURIComponent(issueId)}/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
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

  cancelTask(issueId: string): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(issueId)}/cancel-task`, {
      method: 'POST',
      body: {},
    });
  }

  uncancelTask(issueId: string): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(issueId)}/uncancel`, {
      method: 'POST',
      body: {},
    });
  }

  acceptIssue(issueId: string): Promise<IssueDetail> {
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(issueId)}/accept`, { method: 'POST', body: {} });
  }

  rejectIssue(issueId: string, comment?: string, attachmentIds: string[] = []): Promise<IssueDetail> {
    const payload: { comment?: string; attachment_ids?: string[] } = {};
    if (comment?.trim()) payload.comment = comment.trim();
    if (attachmentIds.length > 0) payload.attachment_ids = attachmentIds;
    return this.request<IssueDetail>(`/api/issues/${encodeURIComponent(issueId)}/reject`, {
      method: 'POST',
      body: payload,
    });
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

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await invoke('open_url', { url });
}

export async function runLoginInTerminal(command: string): Promise<void> {
  if (!isTauri()) {
    await navigator.clipboard?.writeText(command).catch(() => {});
    window.open(`data:text/plain,${encodeURIComponent(command)}`, '_blank', 'noopener,noreferrer');
    return;
  }
  await invoke('run_in_terminal', { command });
}

export async function pickDirectory(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ directory: true, multiple: false, title: 'Select project working directory' });
  return typeof result === 'string' ? result : null;
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  if (!isTauri()) throw new Error('Auto-update is only available in the Litecode desktop app.');
  return invoke<AppUpdateInfo>('check_app_update');
}

export async function downloadAndInstallUpdate(input: {
  url: string;
  size: number;
  version: string;
  sha256: string | null;
}): Promise<void> {
  await invoke('download_and_install_update', input);
}

export function listenAppUpdateProgress(
  handler: (progress: AppUpdateProgress) => void,
): Promise<UnlistenFn> {
  return listen<AppUpdateProgress>('app-update-progress', (event) => handler(event.payload));
}
