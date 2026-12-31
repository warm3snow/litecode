import { advanceNextRun } from './automation-schedule';
import { NotFoundError } from './errors';
import type { RunnerEvent } from './runner';
import type { Store } from './store';
import type { Automation, Issue } from './types';

export interface AutomationRunner {
  start(issueId: string): Promise<unknown>;
}

export interface SchedulerOptions {
  store: Store;
  runner: AutomationRunner;
  onEvent?: (event: RunnerEvent) => void;
  intervalMs?: number;
  now?: () => number;
}

export class Scheduler {
  private readonly store: Store;
  private readonly runner: AutomationRunner;
  private readonly onEvent?: (event: RunnerEvent) => void;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(options: SchedulerOptions) {
    this.store = options.store;
    this.runner = options.runner;
    this.onEvent = options.onEvent;
    this.intervalMs = options.intervalMs ?? 5000;
    this.now = options.now ?? (() => Date.now());
  }

  private emit(event: RunnerEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      /* listeners must never break scheduling */
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    (this.timer as unknown as { unref?: () => void }).unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = this.store.listDueAutomations(this.now());
      for (const automation of due) {
        try {
          await this.runScheduled(automation);
        } catch (err) {
          console.error(
            `[scheduler] automation ${automation.id} failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private resolveAgent(automation: Automation) {
    if (automation.agent_id) {
      const explicit = this.store.getAgent(automation.agent_id);
      if (explicit) return explicit;
    }
    return this.store.getDefaultAgent();
  }

  private async createAndRun(automation: Automation): Promise<Issue> {
    const project = this.store.getProject(automation.project_id);
    if (!project) throw new NotFoundError('Project not found');
    const agent = this.resolveAgent(automation);
    const issue = this.store.createIssue({
      project_id: project.id,
      title: automation.name,
      description: automation.prompt,
      status: 'todo',
      priority: 'medium',
      assignee_agent_id: agent?.id ?? null,
      auto_run: Boolean(agent),
      automation_id: automation.id,
    });
    if (agent) {
      try {
        await this.runner.start(issue.id);
      } catch (err) {
        this.store.addComment(issue.id, {
          author_type: 'system',
          author_name: 'Litecode',
          body: `Auto-run could not start: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      this.store.addComment(issue.id, {
        author_type: 'system',
        author_name: 'Litecode',
        body: 'No default Agent is available; the scheduled task was created in To Do.',
      });
    }
    this.emit({ type: 'issue.updated', issueId: issue.id });
    return this.store.getIssue(issue.id)!;
  }

  private async runScheduled(automation: Automation): Promise<Issue> {
    const nowMs = this.now();
    const issue = await this.createAndRun(automation);
    const nextRunAt = advanceNextRun(automation.schedule_type, automation.schedule_value, nowMs);
    this.store.recordAutomationRun(automation.id, {
      last_run_at: nowMs,
      next_run_at: nextRunAt,
      enabled: automation.schedule_type === 'once' ? false : automation.enabled,
    });
    this.emit({ type: 'automation.updated', automationId: automation.id });
    return issue;
  }

  async triggerNow(id: string): Promise<Issue> {
    const automation = this.store.getAutomation(id);
    if (!automation) throw new NotFoundError('Automation not found');
    const nowMs = this.now();
    const issue = await this.createAndRun(automation);
    this.store.recordAutomationRun(automation.id, { last_run_at: nowMs });
    this.emit({ type: 'automation.updated', automationId: automation.id });
    return issue;
  }
}
