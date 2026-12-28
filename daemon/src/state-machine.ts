import { ValidationError } from './errors';
import type { IssueStatus, RunStatus } from './types';

export type IssueTransitionSource = 'manual' | 'run' | 'recovery';

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  backlog: 'Backlog',
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'To Review',
  done: 'Done',
};

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  canceled: 'Canceled',
};

/** Only these statuses may be used when creating an issue. */
export const ISSUE_CREATE_STATUSES: readonly IssueStatus[] = ['backlog', 'todo'];

/** User/API-driven issue transitions. `in_progress -> in_review` is intentionally absent. */
export const MANUAL_ISSUE_TRANSITIONS: Record<IssueStatus, IssueStatus[]> = {
  backlog: ['todo'],
  todo: ['backlog'],
  in_progress: [],
  in_review: ['done', 'todo'],
  done: ['todo'],
};

/** Only ready-to-run statuses can start a new agent run. */
export const RUN_START_ISSUE_STATUSES: readonly IssueStatus[] = ['backlog', 'todo'];

const ISSUE_TRANSITIONS: Record<IssueTransitionSource, Partial<Record<IssueStatus, IssueStatus[]>>> = {
  manual: MANUAL_ISSUE_TRANSITIONS,
  run: {
    backlog: ['in_progress'],
    todo: ['in_progress'],
    in_progress: ['in_review', 'todo'],
  },
  recovery: {
    in_progress: ['todo'],
  },
};

export const RUN_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  queued: ['running', 'failed', 'canceled'],
  running: ['succeeded', 'failed', 'canceled'],
  succeeded: [],
  failed: [],
  canceled: [],
};

export function canStartRun(status: IssueStatus): boolean {
  return RUN_START_ISSUE_STATUSES.includes(status);
}

export function assertInitialIssueStatus(status: IssueStatus): void {
  if (!ISSUE_CREATE_STATUSES.includes(status)) {
    throw new ValidationError('New tasks must start in Backlog or To Do');
  }
}

export function assertIssueTransition(from: IssueStatus, to: IssueStatus, source: IssueTransitionSource): void {
  if (from === to) return;
  const allowed = ISSUE_TRANSITIONS[source][from] ?? [];
  if (allowed.includes(to)) return;
  if (source === 'manual') {
    if (to === 'in_progress') {
      throw new ValidationError('Start an Agent run to move a task to In Progress; it cannot be set manually');
    }
    if (to === 'in_review') {
      throw new ValidationError('Only a successful Agent run can move a task to To Review');
    }
  }
  throw new ValidationError(
    `Cannot move task from ${ISSUE_STATUS_LABELS[from]} to ${ISSUE_STATUS_LABELS[to]}`,
  );
}

export function assertRunStartable(status: IssueStatus): void {
  if (canStartRun(status)) return;
  if (status === 'in_progress') {
    throw new ValidationError('This task is already in progress; wait for the current run to finish');
  }
  if (status === 'in_review') {
    throw new ValidationError('This task is waiting for review; accept it or request changes before starting a new run');
  }
  if (status === 'done') {
    throw new ValidationError('This task is done; reopen it before starting a new run');
  }
  throw new ValidationError(`Cannot start a run while the task is ${ISSUE_STATUS_LABELS[status]}`);
}

export function assertRunTransition(from: RunStatus, to: RunStatus): void {
  if (from === to) return;
  const allowed = RUN_TRANSITIONS[from] ?? [];
  if (allowed.includes(to)) return;
  throw new ValidationError(
    `Run status cannot change from ${RUN_STATUS_LABELS[from] ?? from} to ${RUN_STATUS_LABELS[to] ?? to}`,
  );
}
