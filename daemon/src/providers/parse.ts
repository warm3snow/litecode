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
  if (lower.includes('read')) return `读取文件 · ${targetText || tool}`;
  if (lower.includes('write') || lower.includes('edit') || lower.includes('patch')) return `编辑文件 · ${targetText || tool}`;
  if (lower === 'bash' || lower.includes('shell') || lower.includes('command')) return `运行命令 · ${targetText || tool}`;
  if (lower.includes('glob') || lower.includes('grep') || lower.includes('search')) return `搜索 · ${targetText || tool}`;
  if (lower.includes('webfetch') || lower.includes('websearch') || lower.includes('fetch')) return `联网 · ${targetText || tool}`;
  return `${tool} · ${targetText || snippet(JSON.stringify(input), 120) || '执行中'}`;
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
      return [{ type: 'status', content: sid ? `会话已建立 · ${sid}` : '会话已建立' }];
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
          content: isError ? `失败 · ${snippet(text, 280) || '工具执行失败'}` : snippet(text, 280) || '完成',
        });
      }
    }
    return events;
  }

  if (type === 'result') {
    const isError = msg.is_error === true;
    const text = typeof msg.result === 'string' ? msg.result.trim() : '';
    if (isError) {
      return [{ type: 'result', ok: false, content: text || String(msg.error ?? msg.subtype ?? '运行失败') }];
    }
    return [{ type: 'result', ok: true, content: text }];
  }

  return [];
}

/** Parser for `codex exec --json`. */
export function parseCodexLine(line: string): AgentEvent[] {
  const msg = parseJson(line);
  if (!msg) return [];
  const type = msg.type;

  if (type === 'thread.started') {
    const id = typeof msg.thread_id === 'string' ? msg.thread_id : '';
    return [{ type: 'status', content: id ? `会话已建立 · ${id}` : '会话已建立' }];
  }
  if (type === 'turn.started') return [{ type: 'status', content: '开始执行' }];
  if (type === 'turn.completed') return [{ type: 'result', ok: true, content: '' }];
  if (type === 'turn.failed') {
    const error = msg.error as { message?: unknown } | undefined;
    const text = typeof error?.message === 'string' ? error.message : 'Codex 运行失败';
    return [{ type: 'result', ok: false, content: text }];
  }
  if (type === 'error') {
    const text =
      (typeof msg.message === 'string' && msg.message) ||
      (typeof (msg.error as { message?: unknown } | undefined)?.message === 'string'
        ? String((msg.error as { message: string }).message)
        : '') ||
      'Codex 运行失败';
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
      return [{ type: 'tool_result', ok, content: ok ? output || '完成' : `退出码 ${exitCode} · ${output || '失败'}` }];
    }

    if (itemType === 'file_change') {
      const changes = Array.isArray(item.changes) ? (item.changes as Array<Record<string, unknown>>) : [];
      const files = changes.map((c) => String(c.path ?? '')).filter(Boolean);
      if (!isDone) return [{ type: 'tool', content: `编辑文件 · ${files.join(', ') || '文件'}` }];
      const status = String(item.status ?? '');
      const ok = status !== 'failed' && status !== 'declined';
      return [{ type: 'tool_result', ok, content: ok ? `${files.length || 1} 个文件已更新` : '文件修改失败' }];
    }

    if (itemType === 'mcp_tool_call') {
      const tool = String(item.tool ?? item.name ?? 'mcp_tool');
      if (!isDone) {
        const args = (item.arguments && typeof item.arguments === 'object' ? item.arguments : {}) as Record<string, unknown>;
        return [{ type: 'tool', content: describeTool(tool, args) }];
      }
      const failed = String(item.status ?? '') === 'failed';
      return [{ type: 'tool_result', ok: !failed, content: failed ? '工具调用失败' : '完成' }];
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
      const text = String(item.message ?? item.text ?? 'Codex 运行出错');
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
      'OpenCode 运行失败';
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
      events.push({ type: 'tool_result', ok, content: ok ? output || '完成' : `失败 · ${output || '工具执行失败'}` });
    }
    return events;
  }

  return [];
}
