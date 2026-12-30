import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Runner, type RunnerEvent } from '../src/runner';
import { Store } from '../src/store';

let store: Store;
let tmp: string;
let runners: Runner[];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'litecode-runner-'));
  store = new Store(':memory:', { attachmentsDir: join(tmp, 'attachments') });
  runners = [];
});

afterEach(() => {
  for (const runner of runners) runner.cancelAll();
  store.close();
  rmSync(tmp, { recursive: true, force: true });
});

function makeRunner(
  events: RunnerEvent[] = [],
  opts: { timeoutMs?: number; env?: Record<string, string> } = {},
): Runner {
  const runner = new Runner({
    store,
    workspaceRoot: join(tmp, 'workspaces'),
    timeoutMs: opts.timeoutMs ?? 10_000,
    env: opts.env,
    onEvent: (event) => events.push(event),
  });
  runners.push(runner);
  return runner;
}

function makeScript(name: string, body: string): string {
  const path = join(tmp, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

async function waitUntil(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out');
    await Bun.sleep(10);
  }
}

describe('Runner', () => {
  test('runs a provider, streams events, comments and moves issue to review', async () => {
    const events: RunnerEvent[] = [];
    const runner = makeRunner(events);
    const script = makeScript('stream.sh', 'cat > /dev/null\necho "line one"\nsleep 0.05\necho "line two"\necho "done"');
    const project = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Builder', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Try the runner', status: 'todo', assignee_agent_id: agent.id });

    const run = await runner.start(issue.id);
    await runner.waitForIdle();

    const detail = store.getIssue(issue.id)!;
    expect(detail.status).toBe('in_review');
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0].status).toBe('succeeded');
    expect(detail.runs[0].started_at).toBeNumber();
    expect(detail.runs[0].finished_at).toBeNumber();
    expect(detail.runs[0].output).toContain('done');
    const agentComment = detail.comments.find((c) => c.author_type === 'agent')!;
    expect(agentComment.author_name).toBe('Builder');
    expect(agentComment.body).toContain('line two');
    expect(detail.assignee_agent_id).toBe(agent.id);

    const runEvents = store.listRunEvents(run.id);
    expect(runEvents.map((e) => e.seq)).toEqual(runEvents.map((_, i) => i + 1));
    expect(runEvents.some((e) => e.type === 'log')).toBe(true);
    expect(events.some((e) => e.type === 'run.event')).toBe(true);
    expect(events.some((e) => e.type === 'run.updated' && e.run.status === 'succeeded')).toBe(true);
    expect(events.some((e) => e.type === 'issue.updated' && e.issueId === issue.id)).toBe(true);
  });

  test('injects bound skills into the prompt and materializes SKILL.md during the run', async () => {
    const runner = makeRunner();
    const skill = store.createSkill({
      name: 'runner-skill',
      description: 'Use when testing skills',
      content: '# Steps\nSKILL_BODY_MARKER\n',
    });
    const script = makeScript(
      'skill-agent.sh',
      [
        'prompt=$(cat)',
        'echo "$prompt" | grep -q "runner-skill" && echo PROMPT_HAS_SKILL',
        'echo "$prompt" | grep -q "SKILL_BODY_MARKER" || true',
        'path=$(printf "%s\\n" "$prompt" | sed -n "s/.*(SKILL.md: \\(.*\\))/\\1/p" | head -1)',
        'grep -q "SKILL_BODY_MARKER" "$path" && echo SKILL_FILE_OK',
      ].join('\n'),
    );
    const project = store.createProject({ name: 'Skills', key: 'SKL' });
    const agent = store.createAgent({
      name: 'Skilled',
      provider: 'custom',
      command: script,
      skill_ids: [skill.id],
    });
    const issue = store.createIssue({ project_id: project.id, title: 'Use a skill', status: 'todo', assignee_agent_id: agent.id });

    await runner.start(issue.id);
    await runner.waitForIdle();
    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('succeeded');
    const comment = detail.comments.find((c) => c.author_type === 'agent')!;
    expect(comment.body).toContain('PROMPT_HAS_SKILL');
    expect(comment.body).toContain('SKILL_FILE_OK');
    expect(detail.runs[0].prompt).toContain('Use when testing skills');
  });

  test('passes the prompt on stdin and runs in the project repo path', async () => {
    const runner = makeRunner();
    const repo = mkdtempSync(join(tmp, 'repo-'));
    const script = makeScript(
      'agent.sh',
      'prompt=$(cat)\necho "pwd=$(pwd)"\necho "$prompt" | grep -q "Fix the bug" && echo "PROMPT_OK"\necho "prompt_chars=${#prompt}"',
    );
    const project = store.createProject({ name: 'Repo', key: 'REPO', repo_path: repo });
    const agent = store.createAgent({ name: 'Custom', provider: 'custom', command: script });
    const issue = store.createIssue({
      project_id: project.id,
      title: 'Fix the bug',
      description: 'Something is broken',
      status: 'todo',
      assignee_agent_id: agent.id,
    });

    const run = await runner.start(issue.id);
    await runner.waitForIdle();

    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('succeeded');
    expect(detail.runs[0].exit_code).toBe(0);
    const comment = detail.comments.find((c) => c.author_type === 'agent')!;
    expect(comment.body).toContain(`pwd=${realpathSync(repo)}`);
    expect(comment.body).toContain('PROMPT_OK');
    expect(comment.body).toContain('prompt_chars=');
    const logs = store.listRunEvents(run.id);
    expect(logs.some((e) => e.type === 'log' && e.content.includes('pwd='))).toBe(true);
    expect(logs.some((e) => e.type === 'status')).toBe(true);
    expect(detail.status).toBe('in_review');
  });

  test('uses the workspace directory when no repo path is configured', async () => {
    const runner = makeRunner();
    const script = makeScript('pwd.sh', 'echo "pwd=$(pwd)"');
    const project = store.createProject({ name: 'NoRepo', key: 'NOREPO' });
    const agent = store.createAgent({ name: 'Custom', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Workspace', status: 'todo', assignee_agent_id: agent.id });
    await runner.start(issue.id);
    await runner.waitForIdle();
    const comment = store.getIssue(issue.id)!.comments.find((c) => c.author_type === 'agent')!;
    expect(comment.body).toContain(join(tmp, 'workspaces', project.id));
  });

  test('marks a non-zero exit as failed and returns the issue to todo', async () => {
    const runner = makeRunner();
    const script = makeScript('fail.sh', 'echo "something broke" >&2\nexit 3');
    const project = store.createProject({ name: 'Fail', key: 'FAIL' });
    const agent = store.createAgent({ name: 'Bad', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Will fail', status: 'todo', assignee_agent_id: agent.id });

    const run = await runner.start(issue.id);
    await runner.waitForIdle();

    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('failed');
    expect(detail.runs[0].exit_code).toBe(3);
    expect(detail.runs[0].error).toContain('exited with code 3');
    expect(detail.status).toBe('todo');
    expect(detail.comments.some((c) => c.author_type === 'system' && c.body.includes('Run failed'))).toBe(true);
    expect(store.listRunEvents(run.id).some((e) => e.type === 'stderr' && e.content.includes('something broke'))).toBe(true);
  });

  test('fails cleanly when the custom command does not exist', async () => {
    const runner = makeRunner();
    const project = store.createProject({ name: 'Missing', key: 'MISS' });
    const agent = store.createAgent({ name: 'Ghost', provider: 'custom', command: '/definitely/not/a/command' });
    const issue = store.createIssue({ project_id: project.id, title: 'No binary', status: 'todo', assignee_agent_id: agent.id });
    const run = await runner.start(issue.id);
    await runner.waitForIdle();
    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('failed');
    expect(detail.runs[0].error).toContain('Custom command not found');
    expect(detail.status).toBe('todo');
  });

  test('rejects a missing repo path and concurrent runs on the same issue', async () => {
    const slowScript = makeScript('slow-guard.sh', 'echo started\nexec sleep 5');
    const runner = makeRunner();
    const project = store.createProject({ name: 'MissingRepo', key: 'MREPO', repo_path: join(tmp, 'nope') });
    const agent = store.createAgent({ name: 'Slow', provider: 'custom', command: slowScript });
    const issue = store.createIssue({ project_id: project.id, title: 'Bad repo', status: 'todo', assignee_agent_id: agent.id });
    await expect(runner.start(issue.id)).rejects.toThrow(/working directory does not exist/i);
    expect(store.listRuns(issue.id)).toHaveLength(0);

    const good = store.createProject({ name: 'Good', key: 'GOOD' });
    const goodIssue = store.createIssue({ project_id: good.id, title: 'Busy', status: 'todo', assignee_agent_id: agent.id });
    await runner.start(goodIssue.id);
    await expect(runner.start(goodIssue.id)).rejects.toThrow(/already has a running Agent/);
    runner.cancelAll();
    await runner.waitForIdle();
  });

  test('cancels an active run and returns the issue to todo', async () => {
    const runner = makeRunner();
    const script = makeScript('slow.sh', 'echo "started"\nexec sleep 5');
    const project = store.createProject({ name: 'Slow', key: 'SLOW' });
    const agent = store.createAgent({ name: 'Slow', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Cancel me', status: 'todo', assignee_agent_id: agent.id });
    const run = await runner.start(issue.id);
    await waitUntil(() => store.getRun(run.id)?.status === 'running');
    await waitUntil(() => store.listRunEvents(run.id).some((e) => e.content === 'started'));
    expect(runner.cancelIssue(issue.id)).toBe(true);
    await runner.waitForIdle();
    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('canceled');
    expect(detail.status).toBe('todo');
    expect(detail.comments.some((c) => c.author_type === 'system' && c.body.includes('canceled'))).toBe(true);
  });

  test('kills runs that exceed the timeout', async () => {
    const runner = makeRunner([], { timeoutMs: 120 });
    const script = makeScript('hang.sh', 'exec sleep 5');
    const project = store.createProject({ name: 'Hang', key: 'HANG' });
    const agent = store.createAgent({ name: 'Hang', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Timeout', status: 'todo', assignee_agent_id: agent.id });
    const run = await runner.start(issue.id);
    await runner.waitForIdle();
    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('failed');
    expect(detail.runs[0].error).toContain('timed out');
    expect(detail.status).toBe('todo');
  });

  test('runs an ACP runtime, streams updates and reports the selected model', async () => {
    const fake = join(tmp, 'fake-acp.js');
    writeFileSync(
      fake,
      `const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const id = msg.id;
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false } } });
  else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id, result: { sessionId: 'acp-sess-1' } });
  else if (msg.method === 'session/set_model') { process.stderr.write('model=' + msg.params.modelId + '\\n'); send({ jsonrpc: '2.0', id, result: {} }); }
  else if (msg.method === 'session/prompt') {
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'execute', title: 'Run command', rawInput: { command: 'echo hi' }, status: 'in_progress' } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-1', update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: 'hi' } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP says hi' } } } });
    send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
});`,
    );
    const script = makeScript('fake-acp.sh', `exec "${process.execPath}" "${fake}"`);
    const previous = process.env.LITECODE_COPILOT_PATH;
    process.env.LITECODE_COPILOT_PATH = script;
    try {
      const runner = makeRunner();
      const project = store.createProject({ name: 'ACP', key: 'ACP' });
      const agent = store.createAgent({ name: 'Copilot', provider: 'copilot', model: 'gpt-test' });
      const issue = store.createIssue({
        project_id: project.id,
        title: 'Use ACP',
        status: 'todo',
        assignee_agent_id: agent.id,
      });
      await runner.start(issue.id);
      await runner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('succeeded');
      expect(detail.runs[0].output).toContain('ACP says hi');
      const comment = detail.comments.find((item) => item.author_type === 'agent')!;
      expect(comment.body).toContain('ACP says hi');
      const events = store.listRunEvents(detail.runs[0].id);
      expect(events.some((event) => event.type === 'tool' && event.content.includes('echo hi'))).toBe(true);
      expect(events.some((event) => event.type === 'status' && event.content.includes('Model selected'))).toBe(true);
      expect(events.some((event) => event.type === 'stderr' && event.content.includes('model=gpt-test'))).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.LITECODE_COPILOT_PATH;
      else process.env.LITECODE_COPILOT_PATH = previous;
    }
  });

  test('merges streamed ACP message chunks into one text block', async () => {
    const fake = join(tmp, 'fake-acp-stream.js');
    writeFileSync(
      fake,
      `const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
const chunk = (text) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-2', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
const thought = (text) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-2', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } } } });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const id = msg.id;
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false } } });
  else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id, result: { sessionId: 'acp-sess-2' } });
  else if (msg.method === 'session/prompt') {
    thought('思考');
    thought('片段');
    chunk('**');
    chunk('结论');
    chunk('**：不是');
    chunk('。');
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'acp-sess-2', update: { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'execute', title: 'Run command', rawInput: { command: 'echo hi' }, status: 'completed' } } });
    chunk('第二段');
    chunk('内容');
    send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
});`,
    );
    const script = makeScript('fake-acp-stream.sh', `exec "${process.execPath}" "${fake}"`);
    const previous = process.env.LITECODE_COPILOT_PATH;
    process.env.LITECODE_COPILOT_PATH = script;
    try {
      const runner = makeRunner();
      const project = store.createProject({ name: 'ACP Stream', key: 'ACPS' });
      const agent = store.createAgent({ name: 'Copilot', provider: 'copilot' });
      const issue = store.createIssue({
        project_id: project.id,
        title: 'Stream chunks',
        status: 'todo',
        assignee_agent_id: agent.id,
      });
      const run = await runner.start(issue.id);
      await runner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('succeeded');
      expect(detail.runs[0].output).toBe('**结论**：不是。\n\n第二段内容');
      expect(detail.comments.find((item) => item.author_type === 'agent')!.body).toBe('**结论**：不是。\n\n第二段内容');
      const textEvents = store.listRunEvents(run.id).filter((event) => event.type === 'text');
      expect(textEvents.map((event) => event.content)).toEqual(['**结论**：不是。', '第二段内容']);
      const thinkingEvents = store.listRunEvents(run.id).filter((event) => event.type === 'thinking');
      expect(thinkingEvents.map((event) => event.content)).toEqual(['思考片段']);
    } finally {
      if (previous === undefined) delete process.env.LITECODE_COPILOT_PATH;
      else process.env.LITECODE_COPILOT_PATH = previous;
    }
  });

  test('runs a claude provider through the stream-json path', async () => {
    const script = makeScript(
      'fake-claude',
      `printf '%s\\n' '{"type":"system","subtype":"init","session_id":"s1"}'
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Inspecting files"},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"README.md"}}]}}'
printf '%s\\n' '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":false,"content":[{"type":"text","text":"read ok"}]}]}}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"Final summary from fake claude"}'`,
    );
    process.env.LITECODE_CLAUDE_PATH = script;
    try {
      const runner = makeRunner();
      const project = store.createProject({ name: 'Claude', key: 'CLAUDE' });
      const agent = store.createAgent({ name: 'FakeClaude', provider: 'claude', model: 'sonnet' });
      const issue = store.createIssue({ project_id: project.id, title: 'Use claude', status: 'todo', assignee_agent_id: agent.id });
      const run = await runner.start(issue.id);
      await runner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('succeeded');
      expect(detail.runs[0].output).toBe('Final summary from fake claude');
      expect(detail.comments.find((c) => c.author_type === 'agent')!.body).toBe('Final summary from fake claude');
      const events = store.listRunEvents(run.id);
      expect(events.some((e) => e.type === 'tool' && e.content.includes('README.md'))).toBe(true);
      expect(events.some((e) => e.type === 'text' && e.content === 'Inspecting files')).toBe(true);
      expect(events.some((e) => e.type === 'log')).toBe(false);
      expect(events.some((e) => e.type === 'status' && e.content === 'Run completed')).toBe(true);
    } finally {
      delete process.env.LITECODE_CLAUDE_PATH;
    }
  });

  test('streams --include-partial-messages deltas immediately and dedupes the full assistant block', async () => {
    const script = makeScript(
      'fake-claude-partial',
      `printf '%s\\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello "}}}'
sleep 0.05
printf '%s\\n' '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"world"}}}'
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Hello world"}]}}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"Final summary"}'`,
    );
    process.env.LITECODE_CLAUDE_PATH = script;
    try {
      const emitted: RunnerEvent[] = [];
      const runner = makeRunner(emitted);
      const project = store.createProject({ name: 'Partial', key: 'PART' });
      const agent = store.createAgent({ name: 'PartialClaude', provider: 'claude' });
      const issue = store.createIssue({ project_id: project.id, title: 'Partial stream', status: 'todo', assignee_agent_id: agent.id });
      const run = await runner.start(issue.id);
      await runner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('succeeded');
      expect(detail.runs[0].output).toBe('Final summary');
      const textEvents = store.listRunEvents(run.id).filter((event) => event.type === 'text');
      expect(textEvents).toHaveLength(1);
      expect(textEvents[0].content).toBe('Hello world');
      const streamed = emitted
        .filter((event): event is Extract<RunnerEvent, { type: 'run.event' }> => event.type === 'run.event')
        .filter((event) => event.event.type === 'text')
        .map((event) => event.event.content);
      expect(streamed).toEqual(['Hello ', 'Hello world']);
    } finally {
      delete process.env.LITECODE_CLAUDE_PATH;
    }
  });

  test('runs a codex provider through codex exec --json with expected arguments', async () => {
    const argsFile = join(tmp, 'codex-args.txt');
    const script = makeScript(
      'fake-codex',
      `printf '%s\\n' "$@" > "$LITECODE_TEST_ARGS"
printf '%s\\n' '{"type":"thread.started","thread_id":"th_1"}'
printf '%s\\n' '{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"bun test"}}'
printf '%s\\n' '{"type":"item.completed","item":{"id":"i1","type":"command_execution","exit_code":0,"aggregated_output":"3 pass"}}'
printf '%s\\n' '{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Codex says done"}}'
printf '%s\\n' '{"type":"turn.completed"}'`,
    );
    process.env.LITECODE_CODEX_PATH = script;
    try {
      const runner = makeRunner([], { env: { LITECODE_TEST_ARGS: argsFile } });
      const repo = mkdtempSync(join(tmp, 'codex-repo-'));
      const project = store.createProject({ name: 'Codex', key: 'CODEX', repo_path: repo });
      const agent = store.createAgent({ name: 'FakeCodex', provider: 'codex', model: 'gpt-test' });
      const issue = store.createIssue({ project_id: project.id, title: 'Use codex', status: 'todo', assignee_agent_id: agent.id });
      const run = await runner.start(issue.id);
      await runner.waitForIdle();
      const detail = store.getIssue(issue.id)!;
      expect(detail.runs[0].status).toBe('succeeded');
      expect(detail.comments.find((c) => c.author_type === 'agent')!.body).toBe('Codex says done');
      const args = (await Bun.file(argsFile).text()).trim().split('\n');
      expect(args.slice(0, 2)).toEqual(['exec', '--json']);
      expect(args).toContain('--skip-git-repo-check');
      expect(args).toContain('-C');
      expect(args).toContain(repo);
      expect(args).toContain('--model');
      expect(args).toContain('gpt-test');
      expect(args).toContain('approval_policy="never"');
      expect(args).toContain('sandbox_mode="workspace-write"');
      expect(args.join('\n')).toContain('Use codex');
      const events = store.listRunEvents(run.id);
      expect(events.some((e) => e.type === 'tool' && e.content.includes('bun test'))).toBe(true);
      expect(events.some((e) => e.type === 'tool_result' && e.content.includes('3 pass'))).toBe(true);
    } finally {
      delete process.env.LITECODE_CODEX_PATH;
    }
  });

  test('treats plain JSON-lines output from a custom command as log text', async () => {
    const runner = makeRunner();
    const script = makeScript(
      'fake-claude.sh',
      `cat > /dev/null
printf '%s\\n' '{"type":"system","subtype":"init","session_id":"s1"}'
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Inspecting files"},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"README.md"}}]}}'
printf '%s\\n' '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":false,"content":[{"type":"text","text":"read ok"}]}]}}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"Final summary from fake claude"}'`,
    );
    const project = store.createProject({ name: 'Parse', key: 'PARSE' });
    const agent = store.createAgent({ name: 'FakeClaude', provider: 'custom', command: script });
    // A custom agent uses the plain parser, so exercise the claude parser through a direct parseLine provider test instead.
    const issue = store.createIssue({ project_id: project.id, title: 'Plain', status: 'todo', assignee_agent_id: agent.id });
    const run = await runner.start(issue.id);
    await runner.waitForIdle();
    const detail = store.getIssue(issue.id)!;
    expect(detail.runs[0].status).toBe('succeeded');
    expect(detail.comments.some((c) => c.author_type === 'agent' && c.body.includes('Final summary from fake claude'))).toBe(true);
    expect(store.listRunEvents(run.id).some((e) => e.type === 'log')).toBe(true);
  });

  test('responds to CodeBuddy tool permission control requests and finishes', async () => {
    const helperPath = join(tmp, 'permission-agent.mjs');
    writeFileSync(
      helperPath,
      `import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
let stage = 0;
rl.on('line', (line) => {
  if (!line.trim()) return;
  if (stage === 0) {
    stage = 1;
    out({ type: 'system', subtype: 'init', session_id: 's1' });
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'ls -la' } }] } });
    out({ type: 'control_request', request_id: 'perm_1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls -la' }, tool_use_id: 'tu_1' } });
    return;
  }
  const message = JSON.parse(line);
  const response = message.response?.response ?? {};
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', is_error: false, content: [{ type: 'text', text: 'allowed=' + String(response.allowed) }] }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'permission handled allowed=' + String(response.allowed) });
});
`,
    );
    const wrapper = makeScript('fake-buddy', `exec "${process.execPath}" "${helperPath}"`);
    process.env.LITECODE_CODEBUDDY_PATH = wrapper;
    try {
      const runner = makeRunner();
      const project = store.createProject({ name: 'Buddy', key: 'BUD' });
      const allowAgent = store.createAgent({ name: 'Allowed', provider: 'codebuddy', auto_approve: true });
      const denyAgent = store.createAgent({ name: 'Denied', provider: 'codebuddy', auto_approve: false });
      const allowIssue = store.createIssue({ project_id: project.id, title: 'Allow tool', status: 'todo', assignee_agent_id: allowAgent.id });
      const denyIssue = store.createIssue({ project_id: project.id, title: 'Deny tool', status: 'todo', assignee_agent_id: denyAgent.id });

      const allowRun = await runner.start(allowIssue.id);
      await runner.waitForIdle();
      const allowDetail = store.getIssue(allowIssue.id)!;
      expect(allowDetail.runs[0].status).toBe('succeeded');
      expect(allowDetail.comments.find((c) => c.author_type === 'agent')!.body).toContain('allowed=true');
      expect(allowDetail.status).toBe('in_review');
      expect(store.listRunEvents(allowRun.id).some((e) => e.type === 'status' && e.content.includes('auto-approved'))).toBe(true);

      const denyRun = await runner.start(denyIssue.id);
      await runner.waitForIdle();
      const denyDetail = store.getIssue(denyIssue.id)!;
      expect(denyDetail.runs[0].status).toBe('succeeded');
      expect(denyDetail.comments.find((c) => c.author_type === 'agent')!.body).toContain('allowed=false');
      expect(store.listRunEvents(denyRun.id).some((e) => e.type === 'status' && e.content.includes('denied'))).toBe(true);
    } finally {
      delete process.env.LITECODE_CODEBUDDY_PATH;
    }
  });

  test('refuses to start from review/done and only restarts after rejection', async () => {
    const runner = makeRunner();
    const script = makeScript('quick.sh', 'cat > /dev/null\necho "delivered"');
    const project = store.createProject({ name: 'Gate', key: 'GATE' });
    const agent = store.createAgent({ name: 'Builder', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Deliver', status: 'todo', assignee_agent_id: agent.id });

    await runner.start(issue.id);
    await runner.waitForIdle();
    expect(store.getIssue(issue.id)!.status).toBe('in_review');

    await expect(runner.start(issue.id)).rejects.toThrow(/waiting for review/);
    expect(store.listRuns(issue.id)).toHaveLength(1);

    store.updateIssue(issue.id, { status: 'done' });
    await expect(runner.start(issue.id)).rejects.toThrow(/done/i);
    expect(store.listRuns(issue.id)).toHaveLength(1);

    store.updateIssue(issue.id, { status: 'todo' });
    await runner.start(issue.id);
    await runner.waitForIdle();
    expect(store.listRuns(issue.id)).toHaveLength(2);
    expect(store.getIssue(issue.id)!.status).toBe('in_review');
  });

  test('passes rejection feedback and screenshot paths into the next run prompt', async () => {
    const promptFile = join(tmp, 'prompt.txt');
    const runner = makeRunner([], { env: { LITECODE_TEST_PROMPT: promptFile } });
    const script = makeScript('capture.sh', 'cat > "$LITECODE_TEST_PROMPT"\necho "done"');
    const project = store.createProject({ name: 'Feedback', key: 'FB' });
    const agent = store.createAgent({ name: 'Builder', provider: 'custom', command: script });
    const issue = store.createIssue({ project_id: project.id, title: 'Adjust UI', status: 'todo', assignee_agent_id: agent.id });
    const attachment = store.saveAttachment({
      name: 'screen.png',
      mime: 'image/png',
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });

    await runner.start(issue.id);
    await runner.waitForIdle();
    expect(store.getIssue(issue.id)!.status).toBe('in_review');

    store.rejectIssue(issue.id, 'Adjust buttons as shown in the screenshot', [attachment.id]);
    await runner.start(issue.id);
    await runner.waitForIdle();

    const prompt = await Bun.file(promptFile).text();
    expect(prompt).toContain('Adjust buttons as shown in the screenshot');
    expect(prompt).toContain('screen.png');
    expect(prompt).toContain(store.attachmentPath(attachment.id)!);
    expect(store.getIssue(issue.id)!.status).toBe('in_review');
  });
});
