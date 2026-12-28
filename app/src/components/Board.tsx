import { useState, type DragEvent } from 'react';
import { ArrowUpRight, FolderOpen, Plus, Sparkles } from 'lucide-react';
import { ISSUE_STATUS_META, ISSUE_STATUS_ORDER } from '../lib/format';
import type { Issue, IssueStatus, Project } from '../lib/types';
import { initials, isActiveRunStatus, PRIORITY_META } from '../lib/format';

interface BoardProps {
  projects: Project[];
  issues: Issue[];
  selectedProjectId: string | null;
  onOpenIssue: (id: string) => void;
  onNewIssue: (status?: IssueStatus) => void;
  onMoveIssue: (id: string, status: IssueStatus) => void;
  onOpenPath: (path: string) => void;
}

const COLUMN_ACCENT: Record<IssueStatus, string> = {
  backlog: '#7d7364',
  todo: '#f5b84b',
  in_progress: '#ff6a3d',
  in_review: '#6fe0c8',
  done: '#c8f169',
};

export function Board({
  projects,
  issues,
  selectedProjectId,
  onOpenIssue,
  onNewIssue,
  onMoveIssue,
  onOpenPath,
}: BoardProps) {
  const [dragOver, setDragOver] = useState<IssueStatus | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const project = selectedProjectId ? projects.find((p) => p.id === selectedProjectId) ?? null : null;
  const visible = selectedProjectId ? issues.filter((issue) => issue.project_id === selectedProjectId) : issues;

  const counts = ISSUE_STATUS_ORDER.reduce<Record<IssueStatus, number>>(
    (acc, status) => {
      acc[status] = visible.filter((issue) => issue.status === status).length;
      return acc;
    },
    { backlog: 0, todo: 0, in_progress: 0, in_review: 0, done: 0 },
  );
  const openCount = counts.backlog + counts.todo + counts.in_progress + counts.in_review;

  const handleDrop = (status: IssueStatus, event: DragEvent) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/litecode-issue') || draggingId;
    setDragOver(null);
    setDraggingId(null);
    if (!id) return;
    const issue = issues.find((item) => item.id === id);
    if (issue && issue.status !== status) onMoveIssue(id, status);
  };

  return (
    <div className="view board-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">
            BOARD / {project ? project.key : 'ALL PROJECTS'}
            {project?.description ? ` · ${project.description}` : ''}
          </div>
          <h1>{project ? project.name : '全部任务'}</h1>
          <p className="page-sub">
            {project
              ? project.description || '把想法写下来，指派给一个 Agent，然后看它完成。'
              : '所有项目的任务集中在这里。从左侧选一个项目可以聚焦查看。'}
          </p>
          {project && (
            <div className="repo-line">
              {project.repo_path ? (
                <>
                  <span className="mono-chip">{project.repo_path}</span>
                  <button className="text-btn" onClick={() => onOpenPath(project.repo_path)} type="button">
                    <FolderOpen size={13} /> 打开目录
                  </button>
                </>
              ) : (
                <span className="muted-note">未绑定代码目录，运行时会使用 Litecode 内部工作区。</span>
              )}
            </div>
          )}
        </div>
        <div className="page-head-side">
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-num">{openCount}</span>
              <span className="stat-label">未完成</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.in_review}</span>
              <span className="stat-label">待验收</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.done}</span>
              <span className="stat-label">已完成</span>
            </div>
          </div>
          <button className="btn primary" onClick={() => onNewIssue('todo')} type="button">
            <Plus size={16} /> 新建 Issue
          </button>
        </div>
      </header>

      <div className="board-scroll">
        <div className="board-grid">
          {ISSUE_STATUS_ORDER.map((status, index) => {
            const meta = ISSUE_STATUS_META[status];
            const columnIssues = visible.filter((issue) => issue.status === status);
            return (
              <section
                key={status}
                className={`column ${dragOver === status ? 'drag-over' : ''}`}
                style={{ ['--col-accent' as string]: COLUMN_ACCENT[status] }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (dragOver !== status) setDragOver(status);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(null);
                }}
                onDrop={(event) => handleDrop(status, event)}
              >
                <header className="column-head">
                  <div className="column-title-row">
                    <span className="col-index">{String(index + 1).padStart(2, '0')}</span>
                    <div>
                      <div className="column-title">{meta.label}</div>
                      <div className="column-en">{meta.en}</div>
                    </div>
                    <span className="column-count">{columnIssues.length}</span>
                    <button
                      className="mini-btn column-add"
                      onClick={() => onNewIssue(status)}
                      title={`在「${meta.label}」新建 Issue`}
                      type="button"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  <div className="column-rule" />
                </header>

                <div className="column-body">
                  {columnIssues.map((issue) => {
                    const active = issue.active_run && isActiveRunStatus(issue.active_run.status);
                    return (
                      <article
                        key={issue.id}
                        className={`issue-card priority-${issue.priority} ${active ? 'running' : ''} ${
                          draggingId === issue.id ? 'dragging' : ''
                        }`}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/litecode-issue', issue.id);
                          setDraggingId(issue.id);
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDragOver(null);
                        }}
                        onClick={() => onOpenIssue(issue.id)}
                      >
                        {active && <div className="card-progress" />}
                        <div className="card-top">
                          <span className="issue-id">{issue.identifier}</span>
                          <span className={`priority-pill p-${issue.priority}`}>{PRIORITY_META[issue.priority].label}</span>
                        </div>
                        <h3 className="card-title">{issue.title}</h3>
                        {issue.description && <p className="card-desc">{issue.description.split('\n')[0]}</p>}
                        <footer className="card-foot">
                          {issue.assignee ? (
                            <span className="assignee">
                              <span className={`avatar avatar-${issue.assignee.provider}`}>
                                {initials(issue.assignee.name)}
                              </span>
                              <span className="assignee-name">{issue.assignee.name}</span>
                            </span>
                          ) : (
                            <span className="unassigned">未指派</span>
                          )}
                          {active && (
                            <span className="run-pill">
                              <Sparkles size={11} /> 运行中
                            </span>
                          )}
                          {!project && issue.project && <span className="card-project">{issue.project.key}</span>}
                          <ArrowUpRight size={14} className="card-arrow" />
                        </footer>
                      </article>
                    );
                  })}

                  {columnIssues.length === 0 && (
                    <button className="column-empty" onClick={() => onNewIssue(status)} type="button">
                      <span className="empty-plus">+</span>
                      <span>{status === 'backlog' ? '记下一个想法' : '添加 Issue'}</span>
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
