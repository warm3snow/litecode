import { useState, type DragEvent } from 'react';
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  FolderKanban,
  FolderOpen,
  Plus,
  Sparkles,
} from 'lucide-react';
import { ISSUE_STATUS_META, ISSUE_STATUS_ORDER, canCreateIssueInStatus, manualIssueTargets } from '../lib/format';
import type { Issue, IssueStatus, Project } from '../lib/types';
import type { IssueCreateStatus } from '../lib/format';
import { initials, isActiveRunStatus, PRIORITY_META, timeAgo } from '../lib/format';

interface BoardProps {
  projects: Project[];
  issues: Issue[];
  selectedProjectId: string | null;
  onOpenIssue: (id: string) => void;
  onNewIssue: (status?: IssueCreateStatus) => void;
  onMoveIssue: (id: string, status: IssueStatus) => void;
  onOpenPath: (path: string) => void;
}

const COLUMN_META: Record<IssueStatus, { color: string; icon: typeof Circle }> = {
  backlog: { color: '#9a9aa1', icon: CircleDashed },
  todo: { color: '#9a9aa1', icon: Circle },
  in_progress: { color: '#e5a000', icon: CircleDot },
  in_review: { color: '#2f9e66', icon: CircleDot },
  done: { color: '#2f9e66', icon: CircleCheck },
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
  const draggingIssue = draggingId ? issues.find((item) => item.id === draggingId) ?? null : null;
  const canDropIn = (status: IssueStatus): boolean =>
    Boolean(draggingIssue && manualIssueTargets(draggingIssue.status).includes(status));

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
    if (issue && issue.status !== status && manualIssueTargets(issue.status).includes(status)) onMoveIssue(id, status);
  };

  return (
    <div className="view board-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">{project ? `Project · ${project.key}` : 'All Projects'}</div>
          <h1>{project ? project.name : 'All Tasks'}</h1>
          <p className="page-sub">
            {project
              ? project.description || 'Capture an idea, assign it to an Agent, and watch it get done.'
              : 'All tasks from every project in one place. Pick a project on the left to focus.'}
          </p>
          {project && (
            <div className="repo-line">
              {project.repo_path ? (
                <>
                  <span className="mono-chip">{project.repo_path}</span>
                  <button className="text-btn" onClick={() => onOpenPath(project.repo_path)} type="button">
                    <FolderOpen size={13} /> Open Folder
                  </button>
                </>
              ) : (
                <span className="muted-note">No local directory bound; runs will use the Litecode workspace.</span>
              )}
            </div>
          )}
        </div>
        <div className="page-head-side">
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-num">{openCount}</span>
              <span className="stat-label">Open</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.in_review}</span>
              <span className="stat-label">To Review</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.done}</span>
              <span className="stat-label">Done</span>
            </div>
          </div>
          <button className="btn primary" onClick={() => onNewIssue('todo')} type="button">
            <Plus size={16} /> New Task
          </button>
        </div>
      </header>

      <div className="board-scroll">
        <div className="board-grid">
          {ISSUE_STATUS_ORDER.map((status) => {
            const meta = ISSUE_STATUS_META[status];
            const colMeta = COLUMN_META[status];
            const StatusIcon = colMeta.icon;
            const columnIssues = visible.filter((issue) => issue.status === status);
            const canCreate = canCreateIssueInStatus(status);
            const dropAllowed = canDropIn(status);
            return (
              <section
                key={status}
                className={`column ${dragOver === status && dropAllowed ? 'drag-over' : ''}`}
                style={{ ['--col-accent' as string]: colMeta.color }}
                onDragOver={(event) => {
                  if (!dropAllowed) return;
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
                    <StatusIcon size={16} strokeWidth={2} className="column-status-icon" />
                    <span className="column-title">{meta.label}</span>
                    <span className="column-count">{columnIssues.length}</span>
                    {canCreate && (
                      <button
                        className="mini-btn column-add"
                        onClick={() => onNewIssue(status as IssueCreateStatus)}
                        title={`New task in ${meta.label}`}
                        type="button"
                      >
                        <Plus size={15} />
                      </button>
                    )}
                  </div>
                </header>

                <div className="column-body">
                  {columnIssues.map((issue) => {
                    const active = issue.active_run && isActiveRunStatus(issue.active_run.status);
                    const cardDraggable = !active && manualIssueTargets(issue.status).length > 0;
                    return (
                      <article
                        key={issue.id}
                        className={`issue-card priority-${issue.priority} ${active ? 'running' : ''} ${
                          draggingId === issue.id ? 'dragging' : ''
                        }`}
                        draggable={cardDraggable}
                        onDragStart={(event) => {
                          if (!cardDraggable) {
                            event.preventDefault();
                            return;
                          }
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
                          <span
                            className={`prio-bars prio-${issue.priority}`}
                            title={`Priority: ${PRIORITY_META[issue.priority].label}`}
                          >
                            <i />
                            <i />
                            <i />
                          </span>
                          <span className="issue-id">{issue.identifier}</span>
                          {active && (
                            <span className="run-pill">
                              <Sparkles size={11} /> Running
                            </span>
                          )}
                        </div>
                        <h3 className="card-title">{issue.title}</h3>
                        {issue.project && (!project || issue.project.id !== project.id) && (
                          <span className="card-project">
                            <FolderKanban size={12} /> {issue.project.name}
                          </span>
                        )}
                        <footer className="card-foot">
                          {issue.assignee ? (
                            <span className="assignee">
                              <span className={`avatar avatar-${issue.assignee.provider}`}>
                                {initials(issue.assignee.name)}
                              </span>
                              <span className="assignee-name">{issue.assignee.name}</span>
                            </span>
                          ) : (
                            <span className="unassigned">Unassigned</span>
                          )}
                          <span className="card-time">{timeAgo(issue.updated_at)}</span>
                        </footer>
                      </article>
                    );
                  })}

                  {columnIssues.length === 0 && canCreate && (
                    <button className="column-empty" onClick={() => onNewIssue(status as IssueCreateStatus)} type="button">
                      <span className="empty-plus">+</span>
                      <span>{status === 'backlog' ? 'Capture an idea' : 'Add a task'}</span>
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
