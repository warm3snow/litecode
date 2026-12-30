import type { AgentEvent } from './types';

function snippet(text: string, limit = 180): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > limit ? `${oneLine.slice(0, limit - 1)}…` : oneLine;
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((block) => {
        if (typeof block === 'string') return block;
        if (block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
          return (block as { text: string }).text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (value && typeof value === 'object') return JSON.stringify(value);
  return '';
}

export function describeTool(name: string, input: Record<string, unknown>): string {
  const tool = name.replace(/^mcp__.*?__/, '');
  const lower = tool.toLowerCase();
  const target =
    input.file_path ??
    input.path ??
    input.command ??
    input.pattern ??
    input.url ??
    input.query ??
    input.prompt ??
    input.description ??
    '';
  const targetText = snippet(String(target), 160);
  if (lower.includes('read')) return `Read file · ${targetText || tool}`;
  if (lower.includes('write') || lower.includes('edit') || lower.includes('patch')) return `Edit file · ${targetText || tool}`;
  if (lower === 'bash' || lower.includes('shell') || lower.includes('command')) return `Run command · ${targetText || tool}`;
  if (lower.includes('glob') || lower.includes('grep') || lower.includes('search')) return `Search · ${targetText || tool}`;
  if (lower.includes('webfetch') || lower.includes('websearch') || lower.includes('fetch')) return `Network · ${targetText || tool}`;
  return `${tool} · ${targetText || snippet(JSON.stringify(input), 120) || 'running'}`;
}

function parseJson(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Parser shared by Claude Code and CodeBuddy `--output-format stream-json`. */
export function parseClaudeLine(line: string): AgentEvent[] {
  const msg = parseJson(line);
  if (!msg) return [];
  const type = msg.type;

  if (type === 'system') {
    if (msg.subtype === 'init') {
      const sid = typeof msg.session_id === 'string' ? msg.session_id : '';
      return [{ type: 'status', content: sid ? `Session started · ${sid}` : 'Session started', ...(sid ? { session_id: sid } : {}) }];
    }
    return [];
  }

  // Incremental model output from `--include-partial-messages`.
  if (type === 'stream_event') {
    const inner = (msg.event && typeof msg.event === 'object' ? msg.event : {}) as Record<string, unknown>;
    if (inner.type !== 'content_block_delta') return [];
    const delta = (inner.delta && typeof inner.delta === 'object' ? inner.delta : {}) as Record<string, unknown>;
    if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
      return [{ type: 'text', content: delta.text, delta: true }];
    }
    if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
      return [{ type: 'thinking', content: delta.thinking, delta: true }];
    }
    return [];
  }

  if (type === 'assistant') {
    const message = msg.message as { content?: unknown } | undefined;
    const blocks = Array.isArray(message?.content) ? (message.content as Array<Record<string, unknown>>) : [];
    const events: AgentEvent[] = [];
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        events.push({ type: 'text', content: block.text.trim() });
      } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
        events.push({ type: 'thinking', content: block.thinking.trim() });
      } else if (block.type === 'tool_use') {
        const name = String(block.name ?? 'tool');
        const input = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown>;
        events.push({ type: 'tool', content: describeTool(name, input) });
      }
    }
    return events;
  }

  if (type === 'user') {
    const message = msg.message as { content?: unknown } | undefined;
    const blocks = Array.isArray(message?.content) ? (message.content as Array<Record<string, unknown>>) : [];
    const events: AgentEvent[] = [];
    for (const block of blocks) {
      if (block && block.type === 'tool_result') {
        const text = textOf(block.content);
        const isError = block.is_error === true;
        events.push({
          type: 'tool_result',
          ok: !isError,
          content: isError ? `Failed · ${snippet(text, 280) || 'Tool execution failed'}` : snippet(text, 280) || 'Done',
        });
      }
    }
    return events;
  }

  if (type === 'result') {
    const isError = msg.is_error === true;
    const text = typeof msg.result === 'string' ? msg.result.trim() : '';
    const sid = typeof msg.session_id === 'string' ? msg.session_id : '';
    const session = sid ? { session_id: sid } : {};
    if (isError) {
      return [{ type: 'result', ok: false, content: text || String(msg.error ?? msg.subtype ?? 'Run failed'), ...session }];
    }
    return [{ type: 'result', ok: true, content: text, ...session }];
  }

  return [];
}

export interface ControlPermissionRequest {
  requestId: string;
  subtype: string;
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
}

/** Parse a `control_request` emitted by stream-json CLIs (tool permission prompts, etc.). */
export function parseControlRequestLine(line: string): ControlPermissionRequest | null {
  const msg = parseJson(line);
  if (!msg || msg.type !== 'control_request') return null;
  const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
  const request = (msg.request && typeof msg.request === 'object' ? msg.request : {}) as Record<string, unknown>;
  const subtype = typeof request.subtype === 'string' ? request.subtype : '';
  if (!requestId || !subtype) return null;
  return {
    requestId,
    subtype,
    toolName: typeof request.tool_name === 'string' ? request.tool_name : '',
    toolUseId: typeof request.tool_use_id === 'string' ? request.tool_use_id : '',
    input: request.input && typeof request.input === 'object' ? (request.input as Record<string, unknown>) : {},
  };
}

/** Build the `control_response` line expected by Claude Code / CodeBuddy for a permission request. */
export function buildControlResponseLine(
  provider: 'claude' | 'codebuddy',
  request: ControlPermissionRequest,
  allowed: boolean,
  reason: string,
): Record<string, unknown> {
  if (request.subtype !== 'can_use_tool') {
    return {
      type: 'control_response',
      response: { subtype: 'error', request_id: request.requestId, error: `Litecode cannot handle control request: ${request.subtype}` },
    };
  }
  if (provider === 'claude') {
    const response = allowed
      ? { behavior: 'allow', updatedInput: request.input }
      : { behavior: 'deny', message: reason };
    return {
      type: 'control_response',
      response: { subtype: 'success', request_id: request.requestId, response },
    };
  }
  return {
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: request.requestId,
      response: { allowed, tool_use_id: request.toolUseId, reason },
    },
  };
}

/** Parser for `codex exec --json`. */
export function parseCodexLine(line: string): AgentEvent[] {
  const msg = parseJson(line);
  if (!msg) return [];
  const type = msg.type;

  if (type === 'thread.started') {
    const id = typeof msg.thread_id === 'string' ? msg.thread_id : '';
    return [{ type: 'status', content: id ? `Session started · ${id}` : 'Session started' }];
  }
  if (type === 'turn.started') return [{ type: 'status', content: 'Execution started' }];
  if (type === 'turn.completed') return [{ type: 'result', ok: true, content: '' }];
  if (type === 'turn.failed') {
    const error = msg.error as { message?: unknown } | undefined;
    const text = typeof error?.message === 'string' ? error.message : 'Codex run failed';
    return [{ type: 'result', ok: false, content: text }];
  }
  if (type === 'error') {
    const text =
      (typeof msg.message === 'string' && msg.message) ||
      (typeof (msg.error as { message?: unknown } | undefined)?.message === 'string'
        ? String((msg.error as { message: string }).message)
        : '') ||
      'Codex run failed';
    return [{ type: 'result', ok: false, content: text }];
  }

  if (type === 'item.started' || type === 'item.completed') {
    const item = (msg.item ?? {}) as Record<string, unknown>;
    const itemType = String(item.type ?? '');
    const isDone = type === 'item.completed';

    if (itemType === 'command_execution') {
      const command = String(item.command ?? '');
      if (!isDone) return [{ type: 'tool', content: describeTool('command_execution', { command }) }];
      const output = snippet(String(item.aggregated_output ?? ''), 280);
      const exitCode = typeof item.exit_code === 'number' ? item.exit_code : 0;
      const ok = exitCode === 0;
      return [{ type: 'tool_result', ok, content: ok ? output || 'Done' : `Exit code ${exitCode} · ${output || 'failed'}` }];
    }

    if (itemType === 'file_change') {
      const changes = Array.isArray(item.changes) ? (item.changes as Array<Record<string, unknown>>) : [];
      const files = changes.map((c) => String(c.path ?? '')).filter(Boolean);
      if (!isDone) return [{ type: 'tool', content: `Edit file · ${files.join(', ') || 'file'}` }];
      const status = String(item.status ?? '');
      const ok = status !== 'failed' && status !== 'declined';
      return [{ type: 'tool_result', ok, content: ok ? `${files.length || 1} file${files.length === 1 ? '' : 's'} updated` : 'File edit failed' }];
    }

    if (itemType === 'mcp_tool_call') {
      const tool = String(item.tool ?? item.name ?? 'mcp_tool');
      if (!isDone) {
        const args = (item.arguments && typeof item.arguments === 'object' ? item.arguments : {}) as Record<string, unknown>;
        return [{ type: 'tool', content: describeTool(tool, args) }];
      }
      const failed = String(item.status ?? '') === 'failed';
      return [{ type: 'tool_result', ok: !failed, content: failed ? 'Tool call failed' : 'Done' }];
    }

    if (itemType === 'agent_message') {
      if (!isDone) return [];
      const text = String(item.text ?? '').trim();
      return text ? [{ type: 'text', content: text }] : [];
    }

    if (itemType === 'reasoning') {
      if (!isDone) return [];
      const text = String(item.text ?? item.summary ?? '').trim();
      return text ? [{ type: 'thinking', content: text }] : [];
    }

    if (itemType === 'error') {
      if (!isDone) return [];
      const text = String(item.message ?? item.text ?? 'Codex run error');
      return [{ type: 'error', content: text }];
    }
  }

  return [];
}

/** Parser for `opencode run --format json`. */
export function parseOpencodeLine(line: string): AgentEvent[] {
  const msg = parseJson(line);
  if (!msg) return [];
  const type = msg.type;
  const part = (msg.part && typeof msg.part === 'object' ? msg.part : {}) as Record<string, unknown>;

  if (type === 'error') {
    const error = (msg.error && typeof msg.error === 'object' ? msg.error : {}) as Record<string, unknown>;
    const data = (error.data && typeof error.data === 'object' ? error.data : {}) as Record<string, unknown>;
    const text =
      (typeof data.message === 'string' && data.message) ||
      (typeof error.message === 'string' && error.message) ||
      (typeof error.name === 'string' && error.name) ||
      'OpenCode run failed';
    return [{ type: 'result', ok: false, content: text }];
  }

  if (type === 'text' || part.type === 'text') {
    const text = typeof part.text === 'string' ? part.text.trim() : '';
    return text ? [{ type: 'text', content: text }] : [];
  }

  if (type === 'reasoning' || part.type === 'reasoning') {
    const text = typeof part.text === 'string' ? part.text.trim() : '';
    return text ? [{ type: 'thinking', content: text }] : [];
  }

  if (type === 'tool_use' || type === 'tool' || part.type === 'tool') {
    const tool = String(part.tool ?? part.name ?? 'tool');
    const state = (part.state && typeof part.state === 'object' ? part.state : {}) as Record<string, unknown>;
    const input = (state.input && typeof state.input === 'object' ? state.input : {}) as Record<string, unknown>;
    const status = String(state.status ?? 'running');
    const events: AgentEvent[] = [{ type: 'tool', content: describeTool(tool, input) }];
    if (status === 'completed' || status === 'error') {
      const output = snippet(String(state.output ?? state.error ?? ''), 280);
      const ok = status === 'completed';
      events.push({ type: 'tool_result', ok, content: ok ? output || 'Done' : `Failed · ${output || 'Tool execution failed'}` });
    }
    return events;
  }

  return [];
}

/** Parser for Gemini CLI `--output-format stream-json`. */
export function parseGeminiLine(line: string): AgentEvent[] {
  const msg = parseJson(line);
  if (!msg) return [];
  const type = msg.type;

  if (type === 'init') {
    const sid = msg.session_id ?? msg.sessionId;
    return [{ type: 'status', content: typeof sid === 'string' && sid ? `Session started · ${sid}` : 'Session started' }];
  }

  if (type === 'message') {
    const role = msg.role;
    if (typeof role === 'string' && role !== 'assistant' && role !== 'model') return [];
    const content = typeof msg.content === 'string' ? msg.content : '';
    if (!content.trim()) return [];
    return [{ type: 'text', content }];
  }

  if (type === 'tool_call') {
    const tool = String(msg.tool_name ?? msg.name ?? 'tool');
    const input = (msg.parameters ?? msg.args ?? msg.input ?? {}) as Record<string, unknown>;
    return [{ type: 'tool', content: describeTool(tool, input) }];
  }

  if (type === 'tool_result') {
    const output = typeof msg.output === 'string' ? msg.output : typeof msg.error === 'string' ? msg.error : '';
    const failed = msg.status === 'error' || msg.status === 'failed' || Boolean(msg.error);
    return [
      {
        type: 'tool_result',
        ok: !failed,
        content: failed ? `Failed · ${snippet(output, 280) || 'Tool execution failed'}` : snippet(output, 280) || 'Done',
      },
    ];
  }

  if (type === 'result') {
    const ok = msg.status === 'success' || msg.status === undefined;
    const err = msg.error as { message?: unknown } | string | undefined;
    const message = typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : '';
    return [{ type: 'result', ok, content: ok ? '' : message || String(msg.status ?? 'Gemini run failed') }];
  }

  if (type === 'error') {
    const err = msg.error as { message?: unknown } | string | undefined;
    const message = typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : '';
    return [{ type: 'result', ok: false, content: message || 'Gemini run failed' }];
  }

  return [];
}
