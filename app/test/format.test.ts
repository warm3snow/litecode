import { describe, expect, test } from 'bun:test';
import {
  canCreateIssueInStatus,
  formatDuration,
  initials,
  isActiveRunStatus,
  manualIssueTargets,
} from '../src/lib/format';

describe('format helpers', () => {
  test('mirrors server issue transitions', () => {
    expect(manualIssueTargets('todo')).toEqual([]);
    expect(manualIssueTargets('in_progress')).toEqual([]);
    expect(manualIssueTargets('in_review')).toEqual(['done', 'todo']);
    expect(manualIssueTargets('done')).toEqual(['todo']);
    expect(canCreateIssueInStatus('todo')).toBe(true);
  });

  test('recognizes active run statuses', () => {
    expect(isActiveRunStatus('queued')).toBe(true);
    expect(isActiveRunStatus('running')).toBe(true);
    expect(isActiveRunStatus('succeeded')).toBe(false);
    expect(isActiveRunStatus('failed')).toBe(false);
    expect(isActiveRunStatus(undefined)).toBe(false);
  });

  test('derives initials and durations', () => {
    expect(initials('Lite Code')).toBe('LC');
    expect(initials('builder')).toBe('BU');
    expect(initials('  ')).toBe('?');
    expect(formatDuration(null, null)).toBe('—');
    expect(formatDuration(1000, 1450)).toBe('450ms');
    expect(formatDuration(1000, 65_000)).toBe('1m 4s');
  });
});
