import { describe, expect, test } from 'bun:test';
import {
  assertInitialIssueStatus,
  assertIssueTransition,
  assertRunStartable,
  assertRunTransition,
  canStartRun,
  MANUAL_ISSUE_TRANSITIONS,
} from '../src/state-machine';

describe('issue state machine', () => {
  test('allows only backlog/todo as initial status', () => {
    expect(() => assertInitialIssueStatus('backlog')).not.toThrow();
    expect(() => assertInitialIssueStatus('todo')).not.toThrow();
    expect(() => assertInitialIssueStatus('in_progress')).toThrow(/Backlog/);
    expect(() => assertInitialIssueStatus('in_review')).toThrow(/Backlog/);
    expect(() => assertInitialIssueStatus('done')).toThrow(/Backlog/);
  });

  test('manual transitions follow the table', () => {
    expect(MANUAL_ISSUE_TRANSITIONS.in_review).toEqual(['done', 'todo']);
    expect(() => assertIssueTransition('backlog', 'todo', 'manual')).not.toThrow();
    expect(() => assertIssueTransition('todo', 'backlog', 'manual')).not.toThrow();
    expect(() => assertIssueTransition('in_review', 'done', 'manual')).not.toThrow();
    expect(() => assertIssueTransition('in_review', 'todo', 'manual')).not.toThrow();
    expect(() => assertIssueTransition('done', 'todo', 'manual')).not.toThrow();

    expect(() => assertIssueTransition('in_progress', 'todo', 'manual')).toThrow(/Cannot move task/);
    expect(() => assertIssueTransition('todo', 'done', 'manual')).toThrow(/Cannot move task/);
    expect(() => assertIssueTransition('in_review', 'in_progress', 'manual')).toThrow(/Start an Agent run/);
    expect(() => assertIssueTransition('todo', 'in_review', 'manual')).toThrow(/successful Agent run.*To Review/);
  });

  test('run and recovery transitions follow the table', () => {
    expect(() => assertIssueTransition('todo', 'in_progress', 'run')).not.toThrow();
    expect(() => assertIssueTransition('backlog', 'in_progress', 'run')).not.toThrow();
    expect(() => assertIssueTransition('in_progress', 'in_review', 'run')).not.toThrow();
    expect(() => assertIssueTransition('in_progress', 'todo', 'run')).not.toThrow();
    expect(() => assertIssueTransition('in_review', 'in_progress', 'run')).toThrow();
    expect(() => assertIssueTransition('in_progress', 'todo', 'recovery')).not.toThrow();
    expect(() => assertIssueTransition('todo', 'in_review', 'recovery')).toThrow();
  });

  test('only ready statuses can start a new run', () => {
    expect(canStartRun('backlog')).toBe(true);
    expect(canStartRun('todo')).toBe(true);
    expect(canStartRun('in_review')).toBe(false);
    expect(canStartRun('done')).toBe(false);
    expect(() => assertRunStartable('in_review')).toThrow(/waiting for review/);
    expect(() => assertRunStartable('done')).toThrow(/done/i);
    expect(() => assertRunStartable('in_progress')).toThrow(/in progress/i);
  });
});

describe('run state machine', () => {
  test('allows active transitions and rejects terminal rewrites', () => {
    expect(() => assertRunTransition('queued', 'running')).not.toThrow();
    expect(() => assertRunTransition('queued', 'failed')).not.toThrow();
    expect(() => assertRunTransition('running', 'succeeded')).not.toThrow();
    expect(() => assertRunTransition('running', 'failed')).not.toThrow();
    expect(() => assertRunTransition('running', 'canceled')).not.toThrow();
    expect(() => assertRunTransition('succeeded', 'running')).toThrow(/Run status/);
    expect(() => assertRunTransition('failed', 'running')).toThrow(/Run status/);
    expect(() => assertRunTransition('canceled', 'succeeded')).toThrow(/Run status/);
  });
});
