import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { augmentedEnv } from './bin-path';
import { buildInvocation, buildIssuePrompt, parserFor, type Invocation } from './providers';
import type { AgentEvent } from './providers/types';
import { NotFoundError, Store, ValidationError } from './store';
import type { Agent, IssueDetail, Run, RunEvent, RunStatus } from './types';

export type RunnerEvent =
  | { type: 'run.updated'; runId: string; issueId: string; run: Run }
  | { type: 'run.event'; runId: string; issueId: string; event: RunEvent }
  | { type: 'issue.updated'; issueId: string }
  | { type: 'agent.updated' }
  | { type: 'project.updated' };

export interface RunnerOptions {
  store: Store;
  workspaceRoot: string;
  onEvent?: (event: RunnerEvent) => void;
  demoDelayMs?: number;
  timeoutMs?: number;
  env?: Record<string, string>;
}

interface CancellableReader {
  cancel(reason?: unknown): Promise<void>;
}

interface ActiveRun {
  canceled: boolean;
  proc?: Bun.Subprocess;
  readers: Set<CancellableReader>;
  timer?: ReturnType<typeof setTimeout>;
  promise: Promise<void>;
}

const MAX_OUTPUT_CHARS = 12_000;

function capOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n…（输出已截断）`;
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Runner {
  private readonly store: Store;
  private readonly workspaceRoot: string;
  private readonly onEvent?: (event: RunnerEvent) => void;
  private readonly demoDelayMs: number;
  private readonly timeoutMs: number;
  private readonly env: Record<string, string>;
  private readonly active = new Map<string, ActiveRun>();

  constructor(options: RunnerOptions) {
    this.store = options.store;
    this.workspaceRoot = options.workspaceRoot;
    this.onEvent = options.onEvent;
    this.demoDelayMs = options.demoDelayMs ?? 120;
    this.timeoutMs = options.timeoutMs ?? 30 * 60 * 1000;
    this.env = options.env ?? {};
  }

  private emit(event: RunnerEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      /* listeners must never break a run */
    }
  }

  private emitRun(run: Run): void {
    this.emit({ type: 'run.updated', runId: run.id, issueId: run.issue_id, run });
  }

  private emitIssue(issueId: string): void {
    this.emit({ type: 'issue.updated', issueId });
  }

  resolveCwd(projectId: string, repoPath: string): string {
    const configured = repoPath.trim();
    if (configured) {
      if (!existsSync(configured) || !statSync(configured).isDirectory()) {
        throw new ValidationError(`项目工作目录不存在: ${configured}`);
      }
      return configured;
    }
    const dir = join(this.workspaceRoot, projectId);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  async start(issueId: string, agentId?: string): Promise<Run> {
    const issue = this.store.getIssue(issueId);
    if (!issue) throw new NotFoundError('Issue 不存在');
    const activeRun = this.store.getActiveRun(issueId);
    if (activeRun) throw new ValidationError('该 Issue 已有运行中的 Agent');
    const agent = agentId ? this.store.getAgent(agentId) : issue.assignee;
    if (!agent) throw new ValidationError('请先为 Issue 指定 Agent');
    const cwd = this.resolveCwd(issue.project.id, issue.project.repo_path);
    const prompt = buildIssuePrompt({
      issue,
      project: issue.project,
      comments: issue.comments,
      agent,
      cwd,
    });

    const run = this.store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt });
    this.store.updateIssue(issue.id, { status: 'in_progress', assignee_agent_id: agent.id });
    this.emitIssue(issue.id);
    this.emit({ type: 'agent.updated' });
    this.emitRun(run);

    const entry: ActiveRun = {
      canceled: false,
      readers: new Set(),
      promise: Promise.resolve(),
    };
    this.active.set(run.id, entry);
    entry.promise = this.execute(run.id, agent, issue, cwd, prompt, entry);
    return run;
  }

  cancelRun(runId: string): boolean {
    const entry = this.active.get(runId);
    if (!entry) return false;
    entry.canceled = true;
    this.kill(entry);
    return true;
  }

  cancelIssue(issueId: string): boolean {
    const run = this.store.getActiveRun(issueId);
    if (!run) return false;
    return this.cancelRun(run.id);
  }

  cancelAll(): number {
    let count = 0;
    for (const entry of this.active.values()) {
      if (!entry.canceled) {
        entry.canceled = true;
        count++;
      }
      this.kill(entry);
    }
    return count;
  }

  async waitForRun(runId: string): Promise<void> {
    const entry = this.active.get(runId);
    if (entry) await entry.promise.catch(() => {});
  }

  async waitForIdle(): Promise<void> {
    while (this.active.size > 0) {
      await Promise.all([...this.active.values()].map((entry) => entry.promise.catch(() => {})));
    }
  }

  activeCount(): number {
    return this.active.size;
  }

  private kill(entry: ActiveRun): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    try {
      entry.proc?.kill(9);
    } catch {
      /* already exited */
    }
    for (const reader of entry.readers) {
      reader.cancel().catch(() => {});
    }
  }

  private async execute(
    runId: string,
    agent: Agent,
    issue: IssueDetail,
    cwd: string,
    prompt: string,
    entry: ActiveRun,
  ): Promise<void> {
    const issueId = issue.id;
    const push = (type: string, content: string): void => {
      const event = this.store.addRunEvent(runId, type, content);
      this.emit({ type: 'run.event', runId, issueId, event });
    };

    let resultEvent: AgentEvent | null = null;
    const assistantParts: string[] = [];
    const plainLines: string[] = [];
    const stderrLines: string[] = [];
    let errorText = '';
    let exitCode: number | null = null;
    let timedOut = false;
    let status: RunStatus = 'failed';

    try {
      const started = this.store.updateRun(runId, { status: 'running', started_at: Date.now() });
      this.emitRun(started);
      this.emit({ type: 'agent.updated' });
      push('status', `启动 ${agent.name} · ${agent.provider}`);

      const invocation: Invocation = buildInvocation(agent, { cwd, prompt });

      if (entry.canceled) {
        status = 'canceled';
        errorText = '已取消';
      } else if (invocation.parser === 'demo') {
        const demo = await this.runDemo(issue, cwd, entry, push);
        resultEvent = { type: 'result', ok: true, content: demo };
        if (entry.canceled) {
          status = 'canceled';
          errorText = '已取消';
        } else {
          status = 'succeeded';
        }
      } else {
        const env: Record<string, string> = {
          ...augmentedEnv(),
          ...this.env,
          ...(invocation.env ?? {}),
          LITECODE_RUN_ID: runId,
          LITECODE_ISSUE_ID: issue.id,
          LITECODE_PROJECT_ID: issue.project.id,
          LITECODE_AGENT_ID: agent.id,
        };
        const proc = Bun.spawn({
          cmd: invocation.cmd,
          cwd,
          env,
          stdin: invocation.stdin !== undefined ? new TextEncoder().encode(invocation.stdin) : 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        });
        entry.proc = proc;

        if (this.timeoutMs > 0) {
          entry.timer = setTimeout(() => {
            timedOut = true;
            this.kill(entry);
          }, this.timeoutMs);
        }

        const parser = parserFor(invocation.parser);
        const onStdout = (line: string): void => {
          if (invocation.parser === 'plain') {
            plainLines.push(line);
            push('log', line);
            return;
          }
          const events = parser(line);
          if (events.length === 0) {
            if (!line.trim().startsWith('{')) push('log', line);
            return;
          }
          for (const event of events) {
            switch (event.type) {
              case 'result':
                resultEvent = event;
                if (event.ok === false) {
                  errorText = event.content || 'Agent 运行失败';
                  push('error', errorText);
                } else if (event.content && assistantParts.length === 0) {
                  push('text', event.content);
                }
                break;
              case 'text':
                assistantParts.push(event.content);
                push('text', event.content);
                break;
              case 'thinking':
                push('thinking', event.content);
                break;
              case 'tool':
                push('tool', event.content);
                break;
              case 'tool_result':
                push('tool_result', event.content);
                break;
              case 'status':
                push('status', event.content);
                break;
              case 'error':
                errorText = event.content;
                push('error', event.content);
                break;
              case 'log':
                push('log', event.content);
                break;
            }
          }
        };
        const onStderr = (line: string): void => {
          const text = line.length > 4000 ? `${line.slice(0, 4000)}…` : line;
          stderrLines.push(text);
          push('stderr', text);
        };

        await Promise.all([
          this.pump(proc.stdout, entry, onStdout),
          this.pump(proc.stderr, entry, onStderr),
        ]);
        exitCode = await proc.exited;
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = undefined;
        }

        // The result is assigned inside the stdout closure, which control-flow analysis cannot see.
        const parsedResult = resultEvent as AgentEvent | null;
        if (entry.canceled) {
          status = 'canceled';
          errorText = '已取消';
        } else if (timedOut) {
          status = 'failed';
          errorText = `运行超时（${Math.round(this.timeoutMs / 1000)}s）`;
        } else if (parsedResult && parsedResult.ok === false) {
          status = 'failed';
          errorText = errorText || 'Agent 运行失败';
        } else if (errorText) {
          status = 'failed';
        } else if (exitCode !== 0) {
          status = 'failed';
          const tail = stderrLines.filter(Boolean).slice(-1)[0] ?? '';
          errorText = tail ? `Agent 进程退出码 ${exitCode}: ${tail.slice(0, 300)}` : `Agent 进程退出码 ${exitCode}`;
        } else {
          status = 'succeeded';
        }
      }
    } catch (err) {
      status = entry.canceled ? 'canceled' : 'failed';
      errorText = err instanceof Error ? err.message : String(err);
      if (!errorText) errorText = '运行失败';
      try {
        push('error', errorText);
      } catch {
        /* store might be closed during shutdown */
      }
    }

    try {
      if (status === 'canceled') errorText = '已取消';
      if (status === 'failed' && !errorText) errorText = '运行失败';

      let output = '';
      if (status === 'succeeded') {
        output =
          (resultEvent?.content ?? '').trim() ||
          assistantParts.join('\n\n').trim() ||
          plainLines.join('\n').trim() ||
          '执行完成（无文本输出）';
      } else {
        output = (resultEvent?.content ?? '').trim() || plainLines.join('\n').trim();
      }
      output = capOutput(output);

      if (status === 'succeeded') push('status', '运行完成');
      else if (status === 'canceled') push('status', '运行已取消');
      else if (!errorText.startsWith('Agent 进程退出码') || !stderrLines.length) push('error', errorText);

      const finished = this.store.updateRun(runId, {
        status,
        output,
        error: status === 'succeeded' ? '' : errorText,
        exit_code: exitCode,
        finished_at: Date.now(),
      });

      if (status === 'succeeded') {
        this.store.addComment(issueId, {
          author_type: 'agent',
          author_id: agent.id,
          author_name: agent.name,
          body: capOutput(output),
        });
        const current = this.store.getIssue(issueId);
        if (current && (current.status === 'in_progress' || current.status === 'todo')) {
          this.store.updateIssue(issueId, { status: 'in_review' });
        }
      } else {
        this.store.addComment(issueId, {
          author_type: 'system',
          author_name: 'Litecode',
          body: status === 'canceled' ? '运行已取消。' : `运行失败：${errorText}`,
        });
        const current = this.store.getIssue(issueId);
        if (current && current.status === 'in_progress') {
          this.store.updateIssue(issueId, { status: 'todo' });
        }
      }

      this.emitRun(finished);
      this.emitIssue(issueId);
      this.emit({ type: 'agent.updated' });
    } catch (err) {
      console.error('[runner] finalize failed', err);
    } finally {
      if (entry.timer) clearTimeout(entry.timer);
      entry.proc = undefined;
      entry.readers.clear();
      this.active.delete(runId);
    }
  }

  private async pump(
    stream: ReadableStream<Uint8Array> | undefined,
    entry: ActiveRun,
    onLine: (line: string) => void,
  ): Promise<void> {
    if (!stream) return;
    const reader = stream.getReader();
    const cancellable: CancellableReader = reader as unknown as CancellableReader;
    entry.readers.add(cancellable);
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf('\n');
        while (index >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, '');
          buffer = buffer.slice(index + 1);
          if (line.trim()) onLine(line);
          index = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) onLine(buffer.replace(/\r$/, ''));
    } catch {
      /* reader canceled or stream closed */
    } finally {
      entry.readers.delete(cancellable);
      try {
        reader.releaseLock();
      } catch {
        /* already released */
      }
    }
  }

  private async runDemo(
    issue: IssueDetail,
    cwd: string,
    entry: ActiveRun,
    push: (type: string, content: string) => void,
  ): Promise<string> {
    const summary = [
      '## 完成摘要',
      '',
      `- 已处理 Issue **${issue.identifier} · ${issue.title}**`,
      `- 工作目录：\`${cwd}\``,
      '- 这是 Demo Agent 的本地模拟执行，未调用真实模型。',
      '- 下一步：查看本次运行的日志与结果，确认后把 Issue 移到 Done。',
    ].join('\n');

    const steps: Array<[string, string]> = [
      ['status', `Demo Agent 开始处理 ${issue.identifier}`],
      ['tool', '读取文件 · README.md'],
      ['tool_result', '完成'],
      ['thinking', '分析 Issue 描述与项目上下文…'],
      ['text', summary],
    ];
    for (const [type, content] of steps) {
      if (entry.canceled) break;
      push(type, content);
      await delay(this.demoDelayMs);
    }
    return summary;
  }
}

export function defaultWorkspaceRoot(): string {
  return join(process.env.LITECODE_HOME || join(homedir(), '.litecode'), 'workspaces');
}
