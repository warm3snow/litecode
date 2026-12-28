import type { IssuePriority, IssueStatus, ProviderId, RunStatus } from './types';

export const ISSUE_STATUS_ORDER: IssueStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done'];

export const ISSUE_STATUS_META: Record<IssueStatus, { label: string; en: string; hint: string }> = {
  backlog: { label: '待规划', en: 'BACKLOG', hint: '先记下来，还没准备开始' },
  todo: { label: '待办', en: 'TO DO', hint: '已就绪，等待 Agent 接单' },
  in_progress: { label: '进行中', en: 'IN PROGRESS', hint: 'Agent 正在工作' },
  in_review: { label: '待验收', en: 'IN REVIEW', hint: 'Agent 已交付，等待你确认' },
  done: { label: '已完成', en: 'DONE', hint: '已验收完成' },
};

export const ISSUE_PRIORITIES: IssuePriority[] = ['none', 'low', 'medium', 'high', 'urgent'];

export const PRIORITY_META: Record<IssuePriority, { label: string; en: string }> = {
  none: { label: '无', en: 'NONE' },
  low: { label: '低', en: 'LOW' },
  medium: { label: '中', en: 'MED' },
  high: { label: '高', en: 'HIGH' },
  urgent: { label: '紧急', en: 'URGENT' },
};

export const RUN_STATUS_META: Record<RunStatus, { label: string; en: string }> = {
  queued: { label: '排队中', en: 'QUEUED' },
  running: { label: '运行中', en: 'RUNNING' },
  succeeded: { label: '成功', en: 'SUCCEEDED' },
  failed: { label: '失败', en: 'FAILED' },
  canceled: { label: '已取消', en: 'CANCELED' },
};

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  codebuddy: 'CodeBuddy',
  opencode: 'OpenCode',
  custom: '自定义命令',
  demo: 'Demo Agent',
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

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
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
