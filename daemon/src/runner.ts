import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { augmentedEnv } from './bin-path';
import { ensureGitRepo, snapshotGitBaseline } from './git';
import { buildFollowUpPrompt, buildInvocation, buildIssuePrompt, parserFor, type Invocation } from './providers';
import { runAcpTurn } from './providers/acp';
import { buildControlResponseLine, describeTool, parseControlRequestLine } from './providers/parse';
import type { AgentEvent } from './providers/types';
import { NotFoundError, Store, ValidationError } from './store';
import { materializeSkills } from './skills';
import { assertRunStartable } from './state-machine';
import type { Agent, AssistantMessage, AssistantQueueItem, Comment, IssueDetail, Run, RunEvent, RunStatus, SkillDetail } from './types';

export type RunnerEvent =
  | { type: 'run.updated'; runId: string; issueId: string; run: Run }
  | { type: 'run.event'; runId: string; issueId: string; event: RunEvent }
  | { type: 'issue.updated'; issueId: string }
  | { type: 'agent.updated' }
  | { type: 'project.updated' }
  | { type: 'automation.updated'; automationId?: string }
  | { type: 'assistant.message'; conversationId: string; message: AssistantMessage }
  | { type: 'assistant.queue'; conversationId: string; items: AssistantQueueItem[]; max: number }
  | { type: 'assistant.updated'; conversationId: string }
  | { type: 'assistant.settings.updated' };

export interface RunnerOptions {
  store: Store;
  workspaceRoot: string;
  skillsRoot?: string;
  onEvent?: (event: RunnerEvent) => void;
  timeoutMs?: number;
  env?: Record<string, string>;
}

interface CancellableReader {
  cancel(reason?: unknown): Promise<void>;
}

interface StdinSink {
  write(chunk: string): number;
  flush(): number | Promise<number>;
  end(): number | Promise<number>;
}

interface ActiveRun {
  canceled: boolean;
  proc?: Bun.Subprocess;
  readers: Set<CancellableReader>;
  timer?: ReturnType<typeof setTimeout>;
  promise: Promise<void>;
}

const MAX_OUTPUT_CHARS = 12_000;
const MAX_EVENT_CHARS = 20_000;
const MAX_STREAM_CHARS = 100_000;
const STREAM_FLUSH_INTERVAL_MS = 250;

function capOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n… (output truncated)`;
}

export class Runner {
  private readonly store: Store;
  private readonly workspaceRoot: string;
  private readonly skillsRoot: string;
  private readonly onEvent?: (event: RunnerEvent) => void;
  private readonly timeoutMs: number;
  private readonly env: Record<string, string>;
  private readonly active = new Map<string, ActiveRun>();

  constructor(options: RunnerOptions) {
    this.store = options.store;
    this.workspaceRoot = options.workspaceRoot;
    this.skillsRoot = options.skillsRoot ?? join(dirname(options.workspaceRoot), 'run-skills');
    this.onEvent = options.onEvent;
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
        throw new ValidationError(`Project working directory does not exist: ${configured}`);
      }
      return configured;
    }
    const dir = join(this.workspaceRoot, projectId);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Resolve the project workspace, initializing Git only when the project enables it. */
  async prepareWorkspace(projectId: string, repoPath: string, gitEnabled = false): Promise<string> {
    const configured = repoPath.trim();
    const dir = configured || join(this.workspaceRoot, projectId);
    if (!configured) mkdirSync(dir, { recursive: true });
    if (gitEnabled && existsSync(dir) && statSync(dir).isDirectory()) await ensureGitRepo(dir);
    return dir;
  }

  async start(issueId: string, agentId?: string): Promise<Run> {
    const issue = this.store.getIssue(issueId);
    if (!issue) throw new NotFoundError('Task not found');
    const activeRun = this.store.getActiveRun(issueId);
    if (activeRun) throw new ValidationError('This task already has a running Agent');
    assertRunStartable(issue.status);
    const agent = agentId ? this.store.getAgent(agentId) : issue.assignee;
    if (!agent) throw new ValidationError('Assign an Agent to the task first');
    // A manual start builds a full issue prompt, so every comment is already included.
    this.store.clearQueuedComments(issueId);
    return this.launch(issue, agent, null);
  }

  private async startFollowUp(issueId: string): Promise<Run | null> {
    const issue = this.store.getIssue(issueId);
    if (!issue) return null;
    if (this.store.getActiveRun(issueId)) return null;
    const agent = issue.assignee;
    if (!agent) return null;
    const comment = this.store.nextQueuedComment(issueId);
    if (!comment) return null;
    this.store.dequeueComment(comment.id);
    if (issue.status !== 'in_progress' && issue.status !== 'todo') {
      try {
        this.store.updateIssue(issueId, { status: 'todo' }, 'manual');
      } catch {
        return null;
      }
    }
    const refreshed = this.store.getIssue(issueId);
    if (!refreshed) return null;
    return this.launch(refreshed, agent, comment);
  }

  private async launch(issue: IssueDetail, agent: Agent, followUpComment: Comment | null): Promise<Run> {
    const cwd = this.resolveCwd(issue.project.id, issue.project.repo_path);
    if (issue.project.git_enabled) await ensureGitRepo(cwd);
    try {
      const baseline = await snapshotGitBaseline(cwd);
      if (baseline) this.store.setIssueGitBaseline(issue.id, baseline.baseCommit, baseline.untracked);
    } catch {
      /* task change tracking is best effort */
    }
    const boundSkills = agent.skills
      .map((item) => this.store.getSkill(item.id))
      .filter((skill): skill is SkillDetail => Boolean(skill));
    let skillDir: string | null = null;
    let skillEntries: Array<{ name: string; description: string; path: string }> = [];
    if (boundSkills.length > 0) {
      const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      skillDir = join(this.skillsRoot, `${issue.id}-${token}`);
      skillEntries = materializeSkills(boundSkills, skillDir).map((skill) => ({
        name: skill.name,
        description: skill.description,
        path: skill.path,
      }));
    }
    const resumeSessionId = this.store.getLatestSessionId(issue.id, agent.id);
    const attachmentPath = (id: string) => this.store.attachmentPath(id);
    const prompt = followUpComment && resumeSessionId
      ? buildFollowUpPrompt({
          issue,
          project: issue.project,
          comment: followUpComment,
          agent,
          cwd,
          attachmentPath,
        })
      : buildIssuePrompt({
          issue,
          project: issue.project,
          comments: issue.comments,
          agent,
          cwd,
          skills: skillEntries,
          attachmentPath,
        });
    if (followUpComment && !resumeSessionId) {
      // Without a resumable session the full prompt covers all pending comments in one run.
      this.store.clearQueuedComments(issue.id);
    }

    const run = this.store.createRun({ issue_id: issue.id, agent_id: agent.id, prompt });
    this.store.clearIssueCanceled(issue.id);
    this.store.updateIssue(issue.id, { status: 'in_progress', assignee_agent_id: agent.id }, 'run');
    this.emitIssue(issue.id);
    this.emit({ type: 'agent.updated' });
    this.emitRun(run);

    const entry: ActiveRun = {
      canceled: false,
      readers: new Set(),
      promise: Promise.resolve(),
    };
    this.active.set(run.id, entry);
    entry.promise = this.execute(run.id, agent, issue, cwd, prompt, entry, skillDir, resumeSessionId);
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
    skillDir: string | null = null,
    resumeSessionId: string | null = null,
  ): Promise<void> {
    const issueId = issue.id;
    let resultEvent: AgentEvent | null = null;
    let assistantText = '';
    let assistantBreak = false;
    const plainLines: string[] = [];
    const stderrLines: string[] = [];
    let errorText = '';
    let exitCode: number | null = null;
    let timedOut = false;
    let status: RunStatus = 'failed';
    let closeStdin: (() => void) | undefined;
    let streamEvent: RunEvent | null = null;
    let streamType = '';
    let streamContent = '';
    let streamDirty = false;
    let streamFlushedAt = 0;
    let streamedText = '';
    let streamedThinking = '';
    const endStream = (): void => {
      if (streamEvent && streamDirty) {
        try {
          streamEvent = this.store.updateRunEventContent(streamEvent.id, streamContent);
        } catch {
          /* store may be closed during shutdown */
        }
      }
      streamEvent = null;
      streamType = '';
      streamContent = '';
      streamDirty = false;
    };
    const push = (type: string, content: string): void => {
      endStream();
      if (type !== 'text' && type !== 'thinking') {
        streamedText = '';
        streamedThinking = '';
      }
      if (type !== 'text' && type !== 'thinking' && assistantText) assistantBreak = true;
      const clipped = content.length > MAX_EVENT_CHARS ? `${content.slice(0, MAX_EVENT_CHARS)}\n… (truncated)` : content;
      const event = this.store.addRunEvent(runId, type, clipped);
      this.emit({ type: 'run.event', runId, issueId, event });
    };
    // Emit every delta immediately, but coalesce persistence so long streams do not hammer SQLite.
    const pushStream = (type: string, content: string): void => {
      if (streamEvent && streamType !== type) endStream();
      if (!streamEvent) {
        const event = this.store.addRunEvent(runId, type, content);
        streamEvent = event;
        streamType = type;
        streamContent = content;
        streamDirty = false;
        streamFlushedAt = Date.now();
        this.emit({ type: 'run.event', runId, issueId, event });
        return;
      }
      streamContent += content;
      if (streamContent.length > MAX_STREAM_CHARS) {
        streamContent = `${streamContent.slice(0, MAX_STREAM_CHARS)}\n… (truncated)`;
      }
      const now = Date.now();
      if (now - streamFlushedAt >= STREAM_FLUSH_INTERVAL_MS) {
        streamEvent = this.store.updateRunEventContent(streamEvent.id, streamContent);
        streamDirty = false;
        streamFlushedAt = now;
      } else {
        streamEvent = { ...streamEvent, content: streamContent };
        streamDirty = true;
      }
      this.emit({ type: 'run.event', runId, issueId, event: streamEvent });
    };

    try {
      const started = this.store.updateRun(runId, { status: 'running', started_at: Date.now() });
      this.emitRun(started);
      this.emit({ type: 'agent.updated' });
      push('status', `Starting ${agent.name} · ${agent.provider}`);

      const invocation: Invocation = buildInvocation(agent, {
        cwd,
        prompt,
        customRuntimes: this.store.listCustomRuntimes(),
        resumeSessionId: resumeSessionId ?? undefined,
      });

      if (entry.canceled) {
        status = 'canceled';
        errorText = 'Canceled';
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
        for (const key of invocation.unsetEnv ?? []) delete env[key];

        const processEvent = (event: AgentEvent): void => {
          if (event.session_id) this.store.setRunSession(runId, event.session_id);
          switch (event.type) {
            case 'result':
              resultEvent = event;
              closeStdin?.();
              if (event.ok === false) {
                errorText = event.content || 'Agent run failed';
                push('error', errorText);
              } else if (event.content && assistantText.length === 0) {
                push('text', event.content);
              }
              break;
            case 'text':
              if (event.delta) {
                if (assistantBreak && assistantText) assistantText += '\n\n';
                assistantBreak = false;
                assistantText += event.content;
                streamedText += event.content;
                pushStream('text', event.content);
              } else {
                const trimmed = event.content.trim();
                if (
                  trimmed &&
                  streamedText.trim() &&
                  streamedText.replace(/\s+/g, ' ').includes(trimmed.replace(/\s+/g, ' '))
                ) {
                  // Already streamed as deltas; skip the full assistant block.
                  break;
                }
                assistantText = assistantText ? `${assistantText}\n\n${event.content}` : event.content;
                assistantBreak = false;
                push('text', event.content);
              }
              break;
            case 'thinking':
              if (event.delta) {
                streamedThinking += event.content;
                pushStream('thinking', event.content);
              } else {
                const trimmed = event.content.trim();
                if (
                  trimmed &&
                  streamedThinking.trim() &&
                  streamedThinking.replace(/\s+/g, ' ').includes(trimmed.replace(/\s+/g, ' '))
                ) {
                  break;
                }
                push('thinking', event.content);
              }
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
        };

        if (invocation.acp) {
          if (this.timeoutMs > 0) {
            entry.timer = setTimeout(() => {
              timedOut = true;
              this.kill(entry);
            }, this.timeoutMs);
          }
          const onAcpStderr = (line: string): void => {
            const text = line.length > 4000 ? `${line.slice(0, 4000)}…` : line;
            stderrLines.push(text);
            push('stderr', text);
          };
          await runAcpTurn({
            cmd: invocation.cmd,
            cwd,
            env,
            prompt,
            model: invocation.acp.model,
            autoApprove: agent.auto_approve,
            resumeSessionId: invocation.acp.resumeSessionId ?? resumeSessionId ?? undefined,
            onSession: (sessionId) => this.store.setRunSession(runId, sessionId),
            onSpawn: (proc) => {
              entry.proc = proc;
            },
            onEvent: processEvent,
            onStderr: onAcpStderr,
          });
          exitCode = 0;
          resultEvent = { type: 'result', ok: true, content: '' };
          if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = undefined;
          }
        } else {
        const interactiveStdin = invocation.parser === 'claude' && invocation.stdin !== undefined;
        const proc = Bun.spawn({
          cmd: invocation.cmd,
          cwd,
          env,
          stdin: interactiveStdin
            ? 'pipe'
            : invocation.stdin !== undefined
              ? new TextEncoder().encode(invocation.stdin)
              : 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        });
        entry.proc = proc;

        const stdinSink = interactiveStdin ? (proc.stdin as unknown as StdinSink) : null;
        let stdinClosed = false;
        const writeStdin = (text: string): void => {
          if (!stdinSink || stdinClosed) return;
          try {
            stdinSink.write(text);
            void Promise.resolve(stdinSink.flush()).catch(() => {});
          } catch {
            /* process already exited */
          }
        };
        closeStdin = (): void => {
          if (!stdinSink || stdinClosed) return;
          stdinClosed = true;
          try {
            void Promise.resolve(stdinSink.end()).catch(() => {});
          } catch {
            /* already closed */
          }
        };
        if (interactiveStdin && invocation.stdin !== undefined) writeStdin(invocation.stdin);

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
          if (interactiveStdin) {
            const control = parseControlRequestLine(line);
            if (control) {
              const allowed = agent.auto_approve;
              const label = control.toolName ? describeTool(control.toolName, control.input) : control.subtype;
              push('status', `Permission request · ${label} → ${allowed ? 'auto-approved' : 'denied (auto-approve is off)'}`);
              const provider = agent.provider === 'claude' ? 'claude' : 'codebuddy';
              const reason = allowed
                ? 'Auto-approve tool calls is enabled in Litecode'
                : 'Auto-approve tool calls is disabled; Litecode runs non-interactively and cannot ask for confirmation';
              const response = buildControlResponseLine(provider, control, allowed, reason);
              writeStdin(`${JSON.stringify(response)}\n`);
              return;
            }
          }
          const events = parser(line);
          if (events.length === 0) {
            if (!line.trim().startsWith('{')) push('log', line);
            return;
          }
          for (const event of events) processEvent(event);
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

        }

        // The result is assigned inside the stdout closure, which control-flow analysis cannot see.
        const parsedResult = resultEvent as AgentEvent | null;
        if (entry.canceled) {
          status = 'canceled';
          errorText = 'Canceled';
        } else if (timedOut) {
          status = 'failed';
          errorText = `Run timed out after ${Math.round(this.timeoutMs / 1000)}s`;
        } else if (parsedResult && parsedResult.ok === false) {
          status = 'failed';
          errorText = errorText || 'Agent run failed';
        } else if (errorText) {
          status = 'failed';
        } else if (exitCode !== 0) {
          status = 'failed';
          const tail = stderrLines.filter(Boolean).slice(-1)[0] ?? '';
          errorText = tail ? `Agent process exited with code ${exitCode}: ${tail.slice(0, 300)}` : `Agent process exited with code ${exitCode}`;
        } else {
          status = 'succeeded';
        }
      }
    } catch (err) {
      status = entry.canceled ? 'canceled' : 'failed';
      errorText = timedOut
        ? `Run timed out after ${Math.round(this.timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : String(err);
      if (!errorText) errorText = 'Run failed';
      try {
        push('error', errorText);
      } catch {
        /* store might be closed during shutdown */
      }
    }

    try {
      endStream();
      if (status === 'canceled') errorText = 'Canceled';
      if (status === 'failed' && !errorText) errorText = 'Run failed';
      // Assigned from the stdout callback, which control-flow analysis cannot see.
      const finalResult = resultEvent as AgentEvent | null;

      let output = '';
      if (status === 'succeeded') {
        output =
          (finalResult?.content ?? '').trim() ||
          assistantText.trim() ||
          plainLines.join('\n').trim() ||
          'Completed (no text output)';
      } else {
        output = (finalResult?.content ?? '').trim() || plainLines.join('\n').trim();
      }
      output = capOutput(output);

      if (status === 'succeeded') push('status', 'Run completed');
      else if (status === 'canceled') push('status', 'Run canceled');
      else if (!errorText.startsWith('Agent process exited with code') || !stderrLines.length) push('error', errorText);

      const finished = this.store.updateRun(runId, {
        status,
        output,
        error: status === 'succeeded' ? '' : errorText,
        exit_code: exitCode,
        finished_at: Date.now(),
      });

      let continueWithQueue = false;
      if (status === 'succeeded') {
        this.store.addComment(issueId, {
          author_type: 'agent',
          author_id: agent.id,
          author_name: agent.name,
          body: capOutput(output),
          run_id: runId,
        });
        if (this.store.nextQueuedComment(issueId)) {
          // Keep the task in progress while the queued follow-up run is launched.
          continueWithQueue = true;
        } else {
          const current = this.store.getIssue(issueId);
          if (current && current.status === 'in_progress') {
            this.store.updateIssue(issueId, { status: 'in_review' }, 'run');
          }
        }
      } else {
        this.store.clearQueuedComments(issueId);
        this.store.addComment(issueId, {
          author_type: 'system',
          author_name: 'Litecode',
          body: status === 'canceled' ? 'Run canceled.' : 'Run failed.',
          run_id: runId,
        });
        const current = this.store.getIssue(issueId);
        if (current && current.status === 'in_progress') {
          this.store.updateIssue(issueId, { status: 'todo' }, 'run');
        }
      }

      this.emitRun(finished);
      this.emitIssue(issueId);
      this.emit({ type: 'agent.updated' });

      if (status === 'succeeded' && continueWithQueue) {
        try {
          const nextRun = await this.startFollowUp(issueId);
          if (!nextRun) {
            this.store.clearQueuedComments(issueId);
            const current = this.store.getIssue(issueId);
            if (current && current.status === 'in_progress') {
              this.store.updateIssue(issueId, { status: 'in_review' }, 'run');
            }
            this.emitIssue(issueId);
          }
        } catch (err) {
          console.error('[runner] failed to start queued follow-up', err);
          this.store.clearQueuedComments(issueId);
          const current = this.store.getIssue(issueId);
          if (current && current.status === 'in_progress') {
            this.store.updateIssue(issueId, { status: 'in_review' }, 'run');
          }
          this.emitIssue(issueId);
        }
      }
    } catch (err) {
      console.error('[runner] finalize failed', err);
    } finally {
      try {
        endStream();
      } catch {
        /* store may be closed during shutdown */
      }
      closeStdin?.();
      if (entry.timer) clearTimeout(entry.timer);
      entry.proc = undefined;
      entry.readers.clear();
      if (skillDir) {
        try {
          rmSync(skillDir, { recursive: true, force: true });
        } catch {
          /* best-effort cleanup */
        }
      }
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

}

export function defaultWorkspaceRoot(): string {
  return join(process.env.LITECODE_HOME || join(homedir(), '.litecode'), 'workspaces');
}
