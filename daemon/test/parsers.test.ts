import { describe, expect, test } from 'bun:test';
import {
  buildControlResponseLine,
  parseClaudeLine,
  parseCodexLine,
  parseControlRequestLine,
  parseGeminiLine,
  parseOpencodeLine,
} from '../src/providers/parse';

describe('Claude Code / CodeBuddy stream-json parser', () => {
  test('maps system init to a status event', () => {
    const events = parseClaudeLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess_1' }));
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('status');
    expect(events[0].content).toContain('sess_1');
  });

  test('maps raw SSE incremental deltas from --include-partial-messages', () => {
    const text = parseClaudeLine(
      JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } },
      }),
    );
    expect(text).toEqual([{ type: 'text', content: 'Hel', delta: true }]);

    const thinking = parseClaudeLine(
      JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
      }),
    );
    expect(thinking).toEqual([{ type: 'thinking', content: 'hmm', delta: true }]);

    const ignored = parseClaudeLine(
      JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } },
      }),
    );
    expect(ignored).toEqual([]);
  });

  test('maps assistant text and tool_use blocks', () => {
    const events = parseClaudeLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'I will inspect the repo.' },
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/repo/README.md' } },
            { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls -la' } },
          ],
        },
      }),
    );
    expect(events.map((e) => e.type)).toEqual(['text', 'tool', 'tool']);
    expect(events[0].content).toBe('I will inspect the repo.');
    expect(events[1].content).toContain('/repo/README.md');
    expect(events[1].content).toContain('Read file');
    expect(events[2].content).toContain('ls -la');
  });

  test('maps tool_result and result events', () => {
    const result = parseClaudeLine(
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'boom' }] }] },
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0].type).toBe('tool_result');
    expect(result[0].ok).toBe(false);
    expect(result[0].content).toContain('boom');

    const done = parseClaudeLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'All done.' }));
    expect(done).toHaveLength(1);
    expect(done[0]).toEqual({ type: 'result', ok: true, content: 'All done.' });

    const failed = parseClaudeLine(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'rate limited' }));
    expect(failed[0]).toEqual({ type: 'result', ok: false, content: 'rate limited' });
  });

  test('ignores blank, non-JSON and unknown lines', () => {
    expect(parseClaudeLine('')).toEqual([]);
    expect(parseClaudeLine('not json')).toEqual([]);
    expect(parseClaudeLine('{"type":"something_else"}')).toEqual([]);
  });
});

describe('stream-json permission control protocol', () => {
  const raw = JSON.stringify({
    type: 'control_request',
    request_id: 'perm_1',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'Bash',
      input: { command: 'ls -la' },
      tool_use_id: 'tu_1',
    },
  });

  test('parses can_use_tool control requests', () => {
    expect(parseControlRequestLine(raw)).toEqual({
      requestId: 'perm_1',
      subtype: 'can_use_tool',
      toolName: 'Bash',
      toolUseId: 'tu_1',
      input: { command: 'ls -la' },
    });
    expect(parseControlRequestLine('{"type":"assistant"}')).toBeNull();
    expect(parseControlRequestLine('not json')).toBeNull();
  });

  test('builds CodeBuddy and Claude responses', () => {
    const request = parseControlRequestLine(raw)!;
    expect(buildControlResponseLine('codebuddy', request, true, 'ok')).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: 'perm_1',
        response: { allowed: true, tool_use_id: 'tu_1', reason: 'ok' },
      },
    });
    expect(buildControlResponseLine('codebuddy', request, false, 'no')).toMatchObject({
      response: { response: { allowed: false, reason: 'no' } },
    });
    expect(buildControlResponseLine('claude', request, true, 'ok')).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: 'perm_1',
        response: { behavior: 'allow', updatedInput: { command: 'ls -la' } },
      },
    });
    expect(buildControlResponseLine('claude', request, false, 'no')).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: 'perm_1',
        response: { behavior: 'deny', message: 'no' },
      },
    });
  });

  test('returns an error response for unsupported control subtypes', () => {
    const request = parseControlRequestLine(
      JSON.stringify({ type: 'control_request', request_id: 'r1', request: { subtype: 'hook_callback' } }),
    )!;
    expect(buildControlResponseLine('codebuddy', request, true, 'ok')).toMatchObject({
      type: 'control_response',
      response: { subtype: 'error', request_id: 'r1' },
    });
  });
});

describe('Codex JSONL parser', () => {
  test('maps thread start, commands, agent messages and completion', () => {
    expect(parseCodexLine(JSON.stringify({ type: 'thread.started', thread_id: 'th_1' }))[0].type).toBe('status');

    const started = parseCodexLine(
      JSON.stringify({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'bun test' } }),
    );
    expect(started[0].type).toBe('tool');
    expect(started[0].content).toContain('bun test');

    const done = parseCodexLine(
      JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', exit_code: 0, aggregated_output: 'ok' } }),
    );
    expect(done[0].type).toBe('tool_result');
    expect(done[0].ok).toBe(true);

    const message = parseCodexLine(
      JSON.stringify({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Implemented the fix.' } }),
    );
    expect(message[0]).toEqual({ type: 'text', content: 'Implemented the fix.' });

    const turnDone = parseCodexLine(JSON.stringify({ type: 'turn.completed' }));
    expect(turnDone[0]).toEqual({ type: 'result', ok: true, content: '' });
  });

  test('maps failures to a failed result event', () => {
    const failed = parseCodexLine(JSON.stringify({ type: 'turn.failed', error: { message: 'model exploded' } }));
    expect(failed[0]).toEqual({ type: 'result', ok: false, content: 'model exploded' });

    const err = parseCodexLine(JSON.stringify({ type: 'error', message: 'bad config' }));
    expect(err[0]).toEqual({ type: 'result', ok: false, content: 'bad config' });
  });
});

describe('OpenCode JSONL parser', () => {
  test('maps text, reasoning and tool events', () => {
    const text = parseOpencodeLine(JSON.stringify({ type: 'text', part: { type: 'text', text: 'Hello from opencode' } }));
    expect(text[0]).toEqual({ type: 'text', content: 'Hello from opencode' });

    const thinking = parseOpencodeLine(JSON.stringify({ type: 'reasoning', part: { type: 'reasoning', text: 'hmm' } }));
    expect(thinking[0]).toEqual({ type: 'thinking', content: 'hmm' });

    const tool = parseOpencodeLine(
      JSON.stringify({
        type: 'tool_use',
        part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'git status' }, output: 'clean' } },
      }),
    );
    expect(tool.some((e) => e.type === 'tool')).toBe(true);
    expect(tool.some((e) => e.type === 'tool_result' && e.ok === true && e.content.includes('clean'))).toBe(true);
  });

  test('maps error events to failed result', () => {
    const err = parseOpencodeLine(JSON.stringify({ type: 'error', error: { name: 'ProviderAuthError', data: { message: 'not logged in' } } }));
    expect(err[0].type).toBe('result');
    expect(err[0].ok).toBe(false);
    expect(err[0].content).toContain('not logged in');
  });
});


describe('Gemini stream-json parser', () => {
  test('maps init, messages, tool calls and results', () => {
    expect(parseGeminiLine(JSON.stringify({ type: 'init', session_id: 'g-1' }))[0].content).toContain('g-1');
    expect(parseGeminiLine(JSON.stringify({ type: 'message', role: 'assistant', content: 'Hello from Gemini' }))[0]).toEqual({
      type: 'text',
      content: 'Hello from Gemini',
    });
    const tool = parseGeminiLine(
      JSON.stringify({ type: 'tool_call', tool_name: 'run_shell_command', parameters: { command: 'ls' } }),
    );
    expect(tool[0].type).toBe('tool');
    expect(tool[0].content).toContain('ls');
    const done = parseGeminiLine(JSON.stringify({ type: 'tool_result', output: 'ok', status: 'success' }));
    expect(done[0]).toMatchObject({ type: 'tool_result', ok: true });
    const result = parseGeminiLine(JSON.stringify({ type: 'result', status: 'success' }));
    expect(result[0]).toEqual({ type: 'result', ok: true, content: '' });
    const failed = parseGeminiLine(JSON.stringify({ type: 'error', error: { message: 'quota exceeded' } }));
    expect(failed[0]).toEqual({ type: 'result', ok: false, content: 'quota exceeded' });
  });
});
