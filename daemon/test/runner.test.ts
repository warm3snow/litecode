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
  store = new Store(':memory:');
  tmp = mkdtempSync(join(tmpdir(), 'litecode-runner-'));
  runners = [];
});

afterEach(() => {
  for (const runner of runners) runner.cancelAll();
  store.close();
  rmSync(tmp, { recursive: true, force: true });
});

function makeRunner(
  events: RunnerEvent[] = [],
  opts: { demoDelayMs?: number; timeoutMs?: number; env?: Record<string, string> } = {},
): Runner {
  const runner = new Runner({
    store,
    workspaceRoot: join(tmp, 'workspaces'),
    demoDelayMs: opts.demoDelayMs ?? 0,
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
  test('runs the demo provider, streams events, comments and moves issue to review', async () => {
    const events: RunnerEvent[] = [];
    const runner = makeRunner(events);
    const project = store.createProject({ name: 'Alpha', key: 'ALP' });
    const agent = store.createAgent({ name: 'Demo', provider: 'demo' });
    const issue = store.createIssue({ project_id: project.id, title: 'Try the demo', status: 'todo', assignee_agent_id: agent.id });

    const run = await runner.start(issue.id);
    await runner.waitForIdle();

    const detail = store.getIssue(issue.id)!;
    expect(detail.status).toBe('in_review');
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0].status).toBe('succeeded');
    expect(detail.runs[0].started_at).toBeNumber();
    expect(detail.runs[0].finished_at).toBeNumber();
    expect(detail.runs[0].output).toContain('完成摘要');
    const agentComment = detail.comments.find((c) => c.author_type === 'agent')!;
    expect(agentComment.author_name).toBe('Demo');
    expect(agentComment.body).toContain('完成摘要');
    expect(detail.assignee_agent_id).toBe(agent.id);

    const runEvents = store.listRunEvents(run.id);
    expect(runEvents.map((e) => e.seq)).toEqual(runEvents.map((_, i) => i + 1));
    expect(runEvents.some((e) => e.type === 'tool')).toBe(true);
    expect(runEvents.some((e) => e.type === 'text')).toBe(true);
    expect(events.some((e) => e.type === 'run.event')).toBe(true);
    expect(events.some((e) => e.type === 'run.updated' && e.run.status === 'succeeded')).toBe(true);
    expect(events.some((e) => e.type === 'issue.updated' && e.issueId === issue.id)).toBe(true);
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
    expect(detail.runs[0].error).toContain('退出码 3');
    expect(detail.status).toBe('todo');
    expect(detail.comments.some((c) => c.author_type === 'system' && c.body.includes('运行失败'))).toBe(true);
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
    expect(detail.runs[0].error).toContain('未找到自定义命令');
    expect(detail.status).toBe('todo');
  });

  test('rejects a missing repo path and concurrent runs on the same issue', async () => {
    const runner = makeRunner();
    const project = store.createProject({ name: 'MissingRepo', key: 'MREPO', repo_path: join(tmp, 'nope') });
    const agent = store.createAgent({ name: 'Demo', provider: 'demo' });
    const issue = store.createIssue({ project_id: project.id, title: 'Bad repo', status: 'todo', assignee_agent_id: agent.id });
    await expect(runner.start(issue.id)).rejects.toThrow(/工作目录不存在/);
    expect(store.listRuns(issue.id)).toHaveLength(0);

    const good = store.createProject({ name: 'Good', key: 'GOOD' });
    const goodIssue = store.createIssue({ project_id: good.id, title: 'Busy', status: 'todo', assignee_agent_id: agent.id });
    const slow = makeRunner([], { demoDelayMs: 30 });
    await slow.start(goodIssue.id);
    await expect(slow.start(goodIssue.id)).rejects.toThrow(/已有运行中/);
    slow.cancelAll();
    await slow.waitForIdle();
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
    expect(detail.comments.some((c) => c.author_type === 'system' && c.body.includes('取消'))).toBe(true);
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
    expect(detail.runs[0].error).toContain('超时');
    expect(detail.status).toBe('todo');
  });

  test('runs a claude provider through the stream-json path', async () => {
    const script = makeScript(
      'fake-claude',
      `cat > /dev/null
printf '%s\\n' '{"type":"system","subtype":"init","session_id":"s1"}'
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
      expect(events.some((e) => e.type === 'status' && e.content === '运行完成')).toBe(true);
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
});
