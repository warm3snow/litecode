import type { Locale } from './locales';
import type { IssuePriority, IssueStatus, Project, RunStatus } from './types';

export const ISSUE_STATUS_ORDER: IssueStatus[] = ['todo', 'in_progress', 'in_review', 'done'];

export type IssueCreateStatus = 'todo';

export const ISSUE_STATUS_META: Record<IssueStatus, { label: string; en: string; hint: string }> = {
  todo: { label: 'To Do', en: 'TO DO', hint: 'Ready and waiting for an Agent to pick it up' },
  in_progress: { label: 'In Progress', en: 'IN PROGRESS', hint: 'The Agent is working on it' },
  in_review: { label: 'To Review', en: 'TO REVIEW', hint: 'Delivered by the Agent, waiting for your review' },
  done: { label: 'Done', en: 'DONE', hint: 'Reviewed and accepted' },
};

/** Mirrors daemon/src/state-machine.ts for UI guards; server still validates authoritatively. */
export const MANUAL_ISSUE_TRANSITIONS: Record<IssueStatus, IssueStatus[]> = {
  todo: [],
  in_progress: [],
  in_review: ['done', 'todo'],
  done: ['todo'],
};

export function manualIssueTargets(status: IssueStatus): IssueStatus[] {
  return MANUAL_ISSUE_TRANSITIONS[status] ?? [];
}

export function canCreateIssueInStatus(status: IssueStatus): boolean {
  return status === 'todo';
}

export const ISSUE_PRIORITIES: IssuePriority[] = ['none', 'low', 'medium', 'high', 'urgent'];

export const PRIORITY_META: Record<IssuePriority, { label: string; en: string }> = {
  none: { label: 'None', en: 'NONE' },
  low: { label: 'Low', en: 'LOW' },
  medium: { label: 'Medium', en: 'MED' },
  high: { label: 'High', en: 'HIGH' },
  urgent: { label: 'Urgent', en: 'URGENT' },
};

export const RUN_STATUS_META: Record<RunStatus, { label: string; en: string }> = {
  queued: { label: 'Queued', en: 'QUEUED' },
  running: { label: 'Running', en: 'RUNNING' },
  succeeded: { label: 'Success', en: 'SUCCESS' },
  failed: { label: 'Failed', en: 'FAILED' },
  canceled: { label: 'Canceled', en: 'CANCELED' },
};

export const PROVIDER_LABEL: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  codebuddy: 'CodeBuddy',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  copilot: 'GitHub Copilot CLI',
  cursor: 'Cursor CLI',
  grok: 'Grok',
  kimi: 'Kimi Code',
  qwen: 'Qwen Code',
  droid: 'Droid (Factory)',
  goose: 'Goose',
  cline: 'Cline',
  kilo: 'Kilo Code',
  auggie: 'Auggie',
  hermes: 'Hermes Agent',
  antigravity: 'Antigravity',
  kiro: 'Kiro CLI',
  devin: 'Devin',
  dsh: 'DeepSeek Harness',
  qoder: 'Qoder CLI',
  omp: 'OMP',
  muse: 'Muse Code',
  mimo: 'MiMo Code',
  custom: 'Custom Command',
};

export function isActiveRunStatus(status: RunStatus | undefined): boolean {
  return status === 'queued' || status === 'running';
}

export function initials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const words = clean.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return [...clean].slice(0, 2).join('').toUpperCase();
}

export function timeAgo(ts: number, locale: Locale = 'en'): string {
  const diff = Date.now() - ts;
  if (locale === 'zh') {
    if (diff < 60_000) return '刚刚';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
    return new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
  }
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatDuration(start: number | null, end: number | null): string {
  if (!start) return '—';
  const ms = Math.max(0, (end ?? Date.now()) - start);
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}m ${rest}s`;
}

export function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function truncateMiddle(text: string, max = 48): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

export function plural(count: number, unit: string): string {
  return `${count} ${unit}`;
}

export const INBOX_PROJECT_ID = 'inbox';

export function projectDisplayName(
  project: Pick<Project, 'id' | 'name'>,
  t: (source: string) => string,
): string {
  return project.id === INBOX_PROJECT_ID ? t('Inbox') : project.name;
}

export function formatSchedule(
  type: string,
  value: string,
  t: (source: string, params?: Record<string, string | number>) => string,
): string {
  if (type === 'cron') return t('Cron: {expr}', { expr: value });
  if (type === 'once') {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : t('Once at {time}', { time: formatDateTime(date.getTime()) });
  }
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return value;
  if (ms % 86_400_000 === 0) return t('Every {count} day(s)', { count: ms / 86_400_000 });
  if (ms % 3_600_000 === 0) return t('Every {count} hour(s)', { count: ms / 3_600_000 });
  if (ms % 60_000 === 0) return t('Every {count} minute(s)', { count: ms / 60_000 });
  return `${ms}ms`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
