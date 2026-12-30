/**
 * Generic Agent Client Protocol (ACP) client for local CLI runtimes.
 * Spawns an ACP-capable CLI, speaks JSON-RPC over stdio, and maps updates into Litecode AgentEvents.
 */
import { VERSION } from '../version';
import { describeTool } from './parse';
import type { AgentEvent } from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

class AcpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
    if (Array.isArray(value) && value.length) return value.map(String).join(' ');
  }
  return '';
}

function snippet(text: unknown, limit = 160): string {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

function permissionTool(toolCall: Record<string, unknown>): { tool: string; input: Record<string, unknown> } {
  const raw =
    toolCall.rawInput && typeof toolCall.rawInput === 'object' && !Array.isArray(toolCall.rawInput)
      ? (toolCall.rawInput as Record<string, unknown>)
      : {};
  const locations = Array.isArray(toolCall.locations) ? (toolCall.locations as Array<Record<string, unknown>>) : [];
  const locationPath = firstString(locations[0]?.path);
  const kind = String(toolCall.kind ?? '').toLowerCase();
  const title = firstString(toolCall.title);
  const path = firstString(raw.file_path, raw.filePath, raw.filepath, raw.path, raw.target_file, raw.absolute_path, locationPath);
  const command = firstString(raw.command, raw.cmd, raw.script) || (kind === 'execute' ? title : '');
  const url = firstString(raw.url, raw.href) || (kind === 'fetch' ? title : '');
  const query = firstString(raw.query, raw.pattern, raw.q);
  if (kind === 'execute') return { tool: 'Bash', input: { ...raw, command } };
  if (kind === 'edit') return { tool: 'Edit', input: { ...raw, file_path: path || title } };
  if (kind === 'delete') return { tool: 'Delete', input: { ...raw, file_path: path || title } };
  if (kind === 'move') return { tool: 'Move', input: { ...raw, file_path: path || title } };
  if (kind === 'read' || kind === 'search') return { tool: 'Read', input: { ...raw, file_path: path, ...(query ? { query } : {}) } };
  if (kind === 'fetch') return { tool: 'WebFetch', input: { ...raw, url } };
  return { tool: firstString(raw.tool, raw.name, title) || 'acp_tool', input: raw };
}

function toolOutputText(update: Record<string, unknown>): string {
  const direct = firstString(update.rawOutput, update.output, update.error);
  if (direct) return direct;
  const content = Array.isArray(update.content) ? (update.content as Array<Record<string, unknown>>) : [];
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'content') {
      const inner = item.content as Record<string, unknown> | undefined;
      if (inner && inner.type === 'text') parts.push(String(inner.text ?? ''));
    } else if (item.type === 'text') {
      parts.push(String(item.text ?? ''));
    }
  }
  return parts.join('\n');
}

function terminalStatus(status: string): 'done' | 'error' | 'denied' | null {
  if (status === 'completed' || status === 'done' || status === 'success') return 'done';
  if (status === 'failed' || status === 'error') return 'error';
  if (status === 'rejected' || status === 'denied' || status === 'cancelled') return 'denied';
  return null;
}

function chooseOption(options: unknown, allow: boolean): string | null {
  const list = Array.isArray(options) ? (options as Array<Record<string, unknown>>) : [];
  const pick = (kinds: string[]) => list.find((option) => kinds.includes(String(option.kind ?? '')));
  const chosen = allow
    ? pick(['allow_once']) ?? pick(['allow_always']) ?? list.find((option) => String(option.kind ?? '').startsWith('allow'))
    : pick(['reject_once']) ?? pick(['reject_always']) ?? list.find((option) => String(option.kind ?? '').startsWith('reject'));
  return chosen && chosen.optionId !== undefined ? String(chosen.optionId) : null;
}

class AcpClient {
  readonly proc: ReturnType<typeof Bun.spawn>;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private stderr = '';
  private closed = false;
  private readonly onStderrChunk?: (text: string) => void;
  onNotification: (method: string, params: Record<string, unknown>) => void = () => {};
  onRequest: (method: string, params: Record<string, unknown>) => Promise<unknown> = async () => ({});

  constructor(cmd: string[], cwd: string, env: Record<string, string>, onStderrChunk?: (text: string) => void) {
    this.onStderrChunk = onStderrChunk;
    this.proc = Bun.spawn({
      cmd,
      cwd,
      env,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    void this.readStdout();
    void this.readStderr();
  }

  private write(obj: Record<string, unknown>): void {
    if (this.closed) return;
    try {
      const stdin = this.proc.stdin as unknown as { write(chunk: string): unknown; flush?: () => Promise<number> };
      stdin.write(`${JSON.stringify(obj)}\n`);
      void stdin.flush?.();
    } catch {
      /* child may have exited */
    }
  }

  private async readStdout(): Promise<void> {
    const reader = (this.proc.stdout as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) this.handleLine(line);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) this.handleLine(buf.trim());
    } catch {
      /* stream closed */
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
    this.closed = true;
    const err = new AcpError(this.stderrTail() || 'ACP runtime exited unexpectedly');
    for (const [, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
  }

  private async readStderr(): Promise<void> {
    const reader = (this.proc.stderr as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (chunk) this.onStderrChunk?.(chunk);
        this.stderr = (this.stderr + chunk).slice(-8000);
      }
    } catch {
      /* ignore */
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const hasId = msg.id !== undefined && msg.id !== null;
    const method = typeof msg.method === 'string' ? msg.method : '';
    if (hasId && method) {
      Promise.resolve(this.onRequest(method, (msg.params as Record<string, unknown>) ?? {}))
        .then((result) => this.write({ jsonrpc: '2.0', id: msg.id, result }))
        .catch((err) =>
          this.write({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
          }),
        );
      return;
    }
    if (hasId && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.pending.get(Number(msg.id));
      if (!pending) return;
      this.pending.delete(Number(msg.id));
      if (pending.timer) clearTimeout(pending.timer);
      if (msg.error) {
        const error = msg.error as { message?: string; code?: number; data?: unknown };
        pending.reject(new AcpError(error.message || 'ACP method failed', error.code, error.data));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
    if (method) this.onNotification(method, (msg.params as Record<string, unknown>) ?? {});
  }

  request(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new AcpError(this.stderrTail() || 'ACP runtime is not running'));
        return;
      }
      const id = this.nextId++;
      const call: PendingCall = { resolve, reject };
      if (timeoutMs && timeoutMs > 0) {
        call.timer = setTimeout(() => {
          if (!this.pending.delete(id)) return;
          reject(new AcpError(`${method} timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      }
      this.pending.set(id, call);
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  stderrTail(): string {
    return this.stderr.trim().slice(-2000);
  }

  async close(): Promise<void> {
    this.closed = true;
    try {
      this.proc.kill();
    } catch {
      /* already exited */
    }
    try {
      await Promise.race([this.proc.exited, new Promise((r) => setTimeout(r, 300))]);
    } catch {
      /* ignore */
    }
  }
}

export interface AcpTurnOptions {
  cmd: string[];
  cwd: string;
  env: Record<string, string>;
  prompt: string;
  model?: string;
  autoApprove: boolean;
  resumeSessionId?: string;
  onSession?: (sessionId: string) => void;
  onSpawn: (proc: Bun.Subprocess) => void;
  onEvent: (event: AgentEvent) => void;
  onStderr: (line: string) => void;
}

/** Run one non-interactive ACP turn and emit Litecode AgentEvents. Resolves when the prompt finishes. */
export async function runAcpTurn(options: AcpTurnOptions): Promise<void> {
  const client = new AcpClient(options.cmd, options.cwd, options.env, (chunk) => {
    for (const line of chunk.split(/\r?\n/)) if (line.trim()) options.onStderr(line.trim());
  });
  options.onSpawn(client.proc);
  const { onEvent } = options;
  let acceptingUpdates = false;
  const seenTools = new Set<string>();

  try {
    client.onRequest = async (method, params) => {
      if (method !== 'session/request_permission') {
        throw new Error(`Unsupported ACP client method: ${method}`);
      }
      const toolCall =
        params.toolCall && typeof params.toolCall === 'object' ? (params.toolCall as Record<string, unknown>) : {};
      const { tool, input } = permissionTool(toolCall);
      const label = describeTool(tool, input);
      const allowed = options.autoApprove;
      onEvent({
        type: 'status',
        content: `Permission request · ${label} → ${allowed ? 'auto-approved' : 'denied (auto-approve is off)'}`,
      });
      const optionId = chooseOption(params.options, allowed);
      if (!optionId) return { outcome: { outcome: 'cancelled' } };
      return { outcome: { outcome: 'selected', optionId } };
    };

    client.onNotification = (method, params) => {
      if (method !== 'session/update' || !acceptingUpdates) return;
      const update =
        params.update && typeof params.update === 'object' ? (params.update as Record<string, unknown>) : {};
      const kind = String(update.sessionUpdate ?? '');
      if (kind === 'agent_message_chunk') {
        const content = (update.content && typeof update.content === 'object' ? update.content : {}) as Record<string, unknown>;
        const text = content.type === 'text' ? String(content.text ?? '') : '';
        if (text) onEvent({ type: 'text', content: text, delta: true });
        return;
      }
      if (kind === 'agent_thought_chunk') {
        const content = (update.content && typeof update.content === 'object' ? update.content : {}) as Record<string, unknown>;
        const text = content.type === 'text' ? String(content.text ?? '') : '';
        if (text) onEvent({ type: 'thinking', content: text, delta: true });
        return;
      }
      if (kind === 'tool_call') {
        const { tool, input } = permissionTool(update);
        const id = firstString(update.toolCallId, update.id, update.callId);
        if (id) seenTools.add(id);
        onEvent({ type: 'tool', content: describeTool(tool, input) });
        const status = terminalStatus(String(update.status ?? ''));
        if (status) {
          const out = toolOutputText(update);
          onEvent({
            type: 'tool_result',
            content: status === 'error' ? `Failed${out ? ` · ${snippet(out)}` : ''}` : out ? snippet(out) : 'Done',
          });
        }
        return;
      }
      if (kind === 'tool_call_update') {
        const id = firstString(update.toolCallId, update.id, update.callId);
        if (!id) return;
        if (!seenTools.has(id) && (update.kind || update.title || update.rawInput)) {
          const { tool, input } = permissionTool({ ...update, toolCallId: id });
          seenTools.add(id);
          onEvent({ type: 'tool', content: describeTool(tool, input) });
        }
        const status = terminalStatus(String(update.status ?? ''));
        if (!status) return;
        const out = toolOutputText(update);
        onEvent({
          type: 'tool_result',
          content:
            status === 'error'
              ? `Failed${out ? ` · ${snippet(out)}` : ''}`
              : out
                ? snippet(out)
                : status === 'done'
                  ? 'Done'
                  : 'Denied',
        });
      }
    };

    await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'Litecode', version: VERSION },
      },
      30000,
    );

    let sessionId = '';
    if (options.resumeSessionId) {
      try {
        await client.request(
          'session/load',
          { sessionId: options.resumeSessionId, cwd: options.cwd, mcpServers: [] },
          60000,
        );
        sessionId = options.resumeSessionId;
        onEvent({ type: 'status', content: `Session resumed · ${sessionId}` });
      } catch {
        /* runtime does not support session/load; start a fresh session below */
      }
    }
    if (!sessionId) {
      const created = (await client.request('session/new', { cwd: options.cwd, mcpServers: [] }, 60000)) as {
        sessionId?: unknown;
      };
      sessionId = typeof created?.sessionId === 'string' ? created.sessionId : '';
      if (!sessionId) throw new Error('ACP runtime did not return a sessionId from session/new');
      onEvent({ type: 'status', content: `Session started · ${sessionId}` });
    }
    options.onSession?.(sessionId);

    if (options.model) {
      try {
        await client.request('session/set_model', { sessionId, modelId: options.model }, 10000);
        onEvent({ type: 'status', content: `Model selected · ${options.model}` });
      } catch (err) {
        onEvent({
          type: 'status',
          content: `Model ${options.model} not applied: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    acceptingUpdates = true;
    const result = (await client.request(
      'session/prompt',
      { sessionId, prompt: [{ type: 'text', text: options.prompt }] },
      undefined,
    )) as { stopReason?: unknown } | undefined;
    const stopReason = String(result?.stopReason ?? 'end_turn');
    const ok = stopReason === 'end_turn' || stopReason === 'max_tokens' || stopReason === 'max_turn_requests';
    if (!ok) {
      throw new Error(stopReason === 'cancelled' || stopReason === 'canceled' ? 'Canceled' : `Agent stopped: ${stopReason}`);
    }
  } catch (err) {
    const detail = client.stderrTail();
    const message = err instanceof Error ? err.message : String(err);
    options.onStderr(detail ? `${message}\n${detail}` : message);
    throw err;
  } finally {
    acceptingUpdates = false;
    await client.close();
  }
}
