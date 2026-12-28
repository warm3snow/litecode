import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Clock,
  Loader2,
  Pencil,
  Play,
  Send,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatClock,
  formatDateTime,
  formatDuration,
  initials,
  ISSUE_PRIORITIES,
  ISSUE_STATUS_META,
  ISSUE_STATUS_ORDER,
  isActiveRunStatus,
  PRIORITY_META,
  PROVIDER_LABEL,
  RUN_STATUS_META,
  timeAgo,
} from '../lib/format';
import type { Agent, IssueDetail, IssueStatus, Project, Run, RunEvent } from '../lib/types';
import { Markdown } from './Markdown';

interface IssueDrawerProps {
  issue: IssueDetail;
  projects: Project[];
  agents: Agent[];
  selectedRunId: string | null;
  runEvents: RunEvent[];
  loadingEvents: boolean;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<{ title: string; description: string; status: IssueStatus; priority: string; project_id: string; assignee_agent_id: string | null }>,
  ) => Promise<void>;
  onDelete: (issue: IssueDetail) => void;
  onAddComment: (id: string, body: string) => Promise<void>;
  onStartRun: (id: string) => Promise<void>;
  onCancelRun: (id: string) => Promise<void>;
  onSelectRun: (runId: string) => void;
}

const EVENT_LABEL: Record<string, string> = {
  status: 'STATUS',
  tool: 'TOOL',
  tool_result: 'RESULT',
  text: 'OUTPUT',
  thinking: 'THINK',
  log: 'LOG',
  stderr: 'STDERR',
  error: 'ERROR',
};

function runTone(run: Run): string {
  return `run-${run.status}`;
}

export function IssueDrawer({
  issue,
  projects,
  agents,
  selectedRunId,
  runEvents,
  loadingEvents,
  onClose,
  onUpdate,
  onDelete,
  onAddComment,
  onStartRun,
  onCancelRun,
  onSelectRun,
}: IssueDrawerProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.description);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [outputOpen, setOutputOpen] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditing(false);
    setTitle(issue.title);
    setDescription(issue.description);
    setError('');
  }, [issue.id]);

  useEffect(() => {
    if (!editing) {
      setTitle(issue.title);
      setDescription(issue.description);
    }
  }, [issue.title, issue.description, editing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.modal-backdrop')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [runEvents.length, selectedRunId]);

  const activeRun = issue.active_run;
  const selectedRun = issue.runs.find((run) => run.id === selectedRunId) ?? null;
  const hasAgent = Boolean(issue.assignee_agent_id);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!title.trim()) {
      setError('标题不能为空');
      return;
    }
    await act('edit', async () => {
      await onUpdate(issue.id, { title: title.trim(), description: description.trim() });
      setEditing(false);
    });
  };

  const sendComment = async () => {
    if (!comment.trim()) return;
    const body = comment.trim();
    await act('comment', async () => {
      await onAddComment(issue.id, body);
      setComment('');
    });
  };

  const started = selectedRun?.started_at ? formatDateTime(selectedRun.started_at) : null;
  const ended = selectedRun?.finished_at ? formatDateTime(selectedRun.finished_at) : null;

  return (
    <div className="drawer-layer" role="presentation">
      <div className="drawer-backdrop" onMouseDown={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`${issue.identifier} ${issue.title}`}>
        <header className="drawer-head">
          <div className="drawer-head-top">
            <div className="drawer-id">
              <span className="issue-id">{issue.identifier}</span>
              <span className="drawer-project">{issue.project.key}</span>
              <span className="drawer-created">创建于 {timeAgo(issue.created_at)}</span>
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="关闭详情">
              <X size={18} />
            </button>
          </div>

          {editing ? (
            <div className="drawer-edit">
              <input className="input input-lg" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
              <textarea
                className="textarea"
                rows={5}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="补充描述（支持 Markdown）"
              />
              <div className="drawer-edit-actions">
                <button className="btn ghost" onClick={() => setEditing(false)} type="button" disabled={busy === 'edit'}>
                  取消
                </button>
                <button className="btn primary" onClick={() => void saveEdit()} type="button" disabled={busy === 'edit'}>
                  <Check size={15} /> {busy === 'edit' ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          ) : (
            <div className="drawer-title-row">
              <h2 className="drawer-title">{issue.title}</h2>
              <button
                className="icon-btn small"
                onClick={() => setEditing(true)}
                title="编辑标题和描述"
                type="button"
              >
                <Pencil size={14} />
              </button>
            </div>
          )}
        </header>

        <div className="drawer-scroll">
          {error && (
            <div className="form-error drawer-error">
              <AlertTriangle size={14} /> {error}
            </div>
          )}

          <section className="drawer-meta">
            <label className="meta-field">
              <span>状态</span>
              <select
                className={`select select-status status-${issue.status}`}
                value={issue.status}
                onChange={(event) => void act('status', () => onUpdate(issue.id, { status: event.target.value as IssueStatus }))}
                disabled={Boolean(activeRun)}
                title={activeRun ? 'Agent 运行中，结束后会自动更新状态' : undefined}
              >
                {ISSUE_STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>
                    {ISSUE_STATUS_META[status].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="meta-field">
              <span>优先级</span>
              <select
                className={`select priority-${issue.priority}`}
                value={issue.priority}
                onChange={(event) => void act('priority', () => onUpdate(issue.id, { priority: event.target.value }))}
              >
                {ISSUE_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {PRIORITY_META[priority].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="meta-field">
              <span>项目</span>
              <select
                className="select"
                value={issue.project_id}
                onChange={(event) => void act('project', () => onUpdate(issue.id, { project_id: event.target.value }))}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.key} · {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="meta-field">
              <span>指派给</span>
              <select
                className="select"
                value={issue.assignee_agent_id ?? ''}
                onChange={(event) =>
                  void act('assignee', () => onUpdate(issue.id, { assignee_agent_id: event.target.value || null }))
                }
              >
                <option value="">未指派</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {PROVIDER_LABEL[agent.provider] ?? agent.provider}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="run-action-bar">
            {activeRun ? (
              <>
                <div className="active-run-info">
                  <Loader2 size={16} className="spin" />
                  <div>
                    <div className="active-run-title">
                      {issue.assignee?.name ?? 'Agent'} 正在运行
                    </div>
                    <div className="active-run-sub">
                      开始于 {formatClock(activeRun.started_at ?? activeRun.created_at)} · 已用时{' '}
                      {formatDuration(activeRun.started_at, null)}
                    </div>
                  </div>
                </div>
                <button
                  className="btn danger"
                  onClick={() => void act('cancel', () => onCancelRun(issue.id))}
                  disabled={busy === 'cancel'}
                  type="button"
                >
                  <Square size={13} /> {busy === 'cancel' ? '取消中…' : '停止运行'}
                </button>
              </>
            ) : (
              <>
                <div className="run-action-hint">
                  {hasAgent ? (
                    <>
                      指派：<strong>{issue.assignee?.name}</strong>
                      <span className="dot-sep">·</span>
                      {activeRun ? '' : '点击右侧按钮让 Agent 开始工作'}
                    </>
                  ) : (
                    '先在「指派给」里选一个 Agent，再开始运行。'
                  )}
                </div>
                <div className="run-action-buttons">
                  <button
                    className="btn primary"
                    onClick={() => void act('run', () => onStartRun(issue.id))}
                    disabled={!hasAgent || busy === 'run'}
                    type="button"
                  >
                    <Play size={14} /> {busy === 'run' ? '启动中…' : '让 Agent 开始'}
                  </button>
                  <button className="icon-btn danger-hover" onClick={() => onDelete(issue)} title="删除 Issue" type="button">
                    <Trash2 size={16} />
                  </button>
                </div>
              </>
            )}
          </section>

          <section className="drawer-section">
            <div className="section-label">描述 / DESCRIPTION</div>
            {issue.description.trim() ? (
              <Markdown text={issue.description} className="drawer-desc" />
            ) : (
              <div className="muted-note">还没有描述。点击标题旁的铅笔图标可以补充背景和验收标准。</div>
            )}
          </section>

          <section className="drawer-section">
            <div className="section-label-row">
              <span className="section-label">讨论 / CONVERSATION</span>
              <span className="count-badge">{issue.comments.length}</span>
            </div>
            <div className="comment-list">
              {issue.comments.map((item) => (
                <article key={item.id} className={`comment comment-${item.author_type}`}>
                  <div className={`comment-avatar comment-avatar-${item.author_type}`}>
                    {item.author_type === 'system' ? <Terminal size={13} /> : item.author_type === 'agent' ? initials(item.author_name) : 'Y'}
                  </div>
                  <div className="comment-main">
                    <header className="comment-head">
                      <span className="comment-author">{item.author_name}</span>
                      <span className="comment-role">
                        {item.author_type === 'agent' ? 'AGENT' : item.author_type === 'system' ? 'SYSTEM' : 'YOU'}
                      </span>
                      <span className="comment-time" title={formatDateTime(item.created_at)}>
                        {timeAgo(item.created_at)}
                      </span>
                    </header>
                    <Markdown text={item.body} className="comment-body" />
                  </div>
                </article>
              ))}
              {issue.comments.length === 0 && (
                <div className="muted-note comment-empty">还没有评论。补充一点上下文，或者等 Agent 交付结果。</div>
              )}
            </div>

            <div className="composer">
              <textarea
                className="textarea composer-input"
                rows={3}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void sendComment();
                  }
                }}
                placeholder="写评论…  Agent 运行时也可以补充说明（⌘/Ctrl + Enter 发送）"
              />
              <button
                className="btn primary composer-send"
                onClick={() => void sendComment()}
                disabled={!comment.trim() || busy === 'comment'}
                type="button"
              >
                <Send size={14} /> {busy === 'comment' ? '发送中…' : '发送'}
              </button>
            </div>
          </section>

          <section className="drawer-section runs-section">
            <div className="section-label-row">
              <span className="section-label">执行记录 / RUNS</span>
              <span className="count-badge">{issue.runs.length}</span>
            </div>

            {issue.runs.length === 0 ? (
              <div className="runs-empty">
                <Bot size={20} strokeWidth={1.5} />
                <div>
                  <strong>还没有执行记录</strong>
                  <span>指派 Agent 并点击「让 Agent 开始」，日志会实时出现在这里。</span>
                </div>
              </div>
            ) : (
              <>
                <div className="run-tabs">
                  {issue.runs.map((run, index) => (
                    <button
                      key={run.id}
                      className={`run-tab ${selectedRunId === run.id ? 'active' : ''} ${runTone(run)}`}
                      onClick={() => onSelectRun(run.id)}
                      type="button"
                    >
                      <span className="run-dot" />
                      <span className="run-tab-main">
                        <span className="run-tab-title">
                          #{issue.runs.length - index} · {RUN_STATUS_META[run.status].label}
                        </span>
                        <span className="run-tab-meta">
                          {formatDateTime(run.created_at)} · {formatDuration(run.started_at, run.finished_at)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>

                {selectedRun && (
                  <div className="run-panel">
                    <div className="run-panel-head">
                      <div className="run-panel-title">
                        <span className={`run-status-badge ${runTone(selectedRun)}`}>
                          {isActiveRunStatus(selectedRun.status) && <Loader2 size={12} className="spin" />}
                          {RUN_STATUS_META[selectedRun.status].label}
                        </span>
                        <span className="run-panel-meta">
                          <Clock size={12} /> {formatDuration(selectedRun.started_at, selectedRun.finished_at)}
                          {selectedRun.exit_code !== null && <> · exit {selectedRun.exit_code}</>}
                          {started && <> · 开始 {started}</>}
                          {ended && <> · 结束 {ended}</>}
                        </span>
                      </div>
                      {selectedRun.output && (
                        <button className="text-btn" onClick={() => setOutputOpen((value) => !value)} type="button">
                          <ChevronDown size={14} style={{ transform: outputOpen ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform .15s' }} />
                          最终输出
                        </button>
                      )}
                    </div>

                    {selectedRun.error && (
                      <div className="run-error">
                        <AlertTriangle size={14} /> {selectedRun.error}
                      </div>
                    )}

                    {selectedRun.output && outputOpen && (
                      <div className="run-output">
                        <Markdown text={selectedRun.output} />
                      </div>
                    )}

                    <div className="log-head">
                      <span className="section-label">实时日志 / LIVE LOG</span>
                      <span className="log-count">{runEvents.length} 条</span>
                    </div>
                    <div className="log-viewer" ref={logRef}>
                      {loadingEvents && runEvents.length === 0 && (
                        <div className="log-placeholder">
                          <Loader2 size={14} className="spin" /> 加载日志…
                        </div>
                      )}
                      {!loadingEvents && runEvents.length === 0 && (
                        <div className="log-placeholder">暂无日志事件</div>
                      )}
                      {runEvents.map((event) => (
                        <div key={event.id ?? `${event.run_id}-${event.seq}`} className={`log-line log-${event.type}`}>
                          <span className="log-seq">{String(event.seq).padStart(2, '0')}</span>
                          <span className="log-time">{formatClock(event.created_at)}</span>
                          <span className="log-type">{EVENT_LABEL[event.type] ?? event.type.toUpperCase()}</span>
                          <span className="log-content">{event.content}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
