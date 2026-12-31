import { useEffect, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Ban,
  ChevronLeft,
  Circle,
  CircleCheck,
  CircleDot,
  FolderKanban,
  FolderOpen,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { ISSUE_STATUS_META, ISSUE_STATUS_ORDER, canCreateIssueInStatus, manualIssueTargets } from '../lib/format';
import type { Issue, IssueStatus, Project } from '../lib/types';
import { initials, isActiveRunStatus, PRIORITY_META, projectDisplayName, timeAgo } from '../lib/format';

interface BoardProps {
  projects: Project[];
  issues: Issue[];
  selectedProjectId: string | null;
  onBackToProjects: () => void;
  onOpenIssue: (id: string) => void;
  onNewIssue: () => void;
  onMoveIssue: (id: string, status: IssueStatus) => void;
  onStartRun: (id: string) => void;
  onCancelRun: (id: string) => void;
  onCancelTask: (id: string) => void;
  onUncancelTask: (id: string) => void;
  onDelete: (issue: Issue) => void;
  onOpenPath: (path: string) => void;
}

const COLUMN_META: Record<IssueStatus, { color: string; icon: typeof Circle }> = {
  todo: { color: '#9a9aa1', icon: Circle },
  in_progress: { color: '#e5a000', icon: CircleDot },
  in_review: { color: '#2f9e66', icon: CircleDot },
  done: { color: '#2f9e66', icon: CircleCheck },
};

export function Board({
  projects,
  issues,
  selectedProjectId,
  onBackToProjects,
  onOpenIssue,
  onNewIssue,
  onMoveIssue,
  onStartRun,
  onCancelRun,
  onCancelTask,
  onUncancelTask,
  onDelete,
  onOpenPath,
}: BoardProps) {
  const { locale, t } = useI18n();
  const [dragOver, setDragOver] = useState<IssueStatus | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ issueId: string; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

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
    { todo: 0, in_progress: 0, in_review: 0, done: 0 },
  );
  const openCount = counts.todo + counts.in_progress + counts.in_review;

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
          <button className="back-link" onClick={onBackToProjects} type="button">
            <ChevronLeft size={15} /> {t('Projects')}
          </button>
          <div className="eyebrow">{project ? t('Project · {key}', { key: project.key }) : t('All Projects')}</div>
          <h1>{project ? projectDisplayName(project, t) : t('All Tasks')}</h1>
          <p className="page-sub">
            {project
              ? project.description || t('Capture an idea, assign it to an Agent, and watch it get done.')
              : t('All tasks from every project in one place. Pick a project on the left to focus.')}
          </p>
          {project && (
            <div className="repo-line">
              {project.repo_path ? (
                <>
                  <span className="mono-chip">{project.repo_path}</span>
                  <button className="text-btn" onClick={() => onOpenPath(project.repo_path)} type="button">
                    <FolderOpen size={13} /> {t('Open Folder')}
                  </button>
                </>
              ) : (
                <span className="muted-note">{t('Default workspace · Auto-created by Litecode')}</span>
              )}
            </div>
          )}
        </div>
        <div className="page-head-side">
          <div className="stat-strip">
            <div className="stat">
              <span className="stat-num">{openCount}</span>
              <span className="stat-label">{t('Open')}</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.in_review}</span>
              <span className="stat-label">{t('To Review')}</span>
            </div>
            <div className="stat">
              <span className="stat-num">{counts.done}</span>
              <span className="stat-label">{t('Done')}</span>
            </div>
          </div>
          <button className="btn primary" onClick={() => onNewIssue()} type="button">
            <Plus size={16} /> {t('New Task')}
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
                    <span className="column-title">{t(meta.label)}</span>
                    <span className="column-count">{columnIssues.length}</span>
                    {canCreate && (
                      <button
                        className="mini-btn column-add"
                        onClick={() => onNewIssue()}
                        title={t('New task in {column}', { column: t(meta.label) })}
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
                          issue.canceled_at ? 'canceled' : ''
                        } ${draggingId === issue.id ? 'dragging' : ''}`}
                        draggable={cardDraggable}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setMenu({ issueId: issue.id, x: event.clientX, y: event.clientY });
                        }}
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
                            title={t('Priority: {priority}', { priority: t(PRIORITY_META[issue.priority].label) })}
                          >
                            <i />
                            <i />
                            <i />
                          </span>
                          <span className="issue-id">{issue.identifier}</span>
                          {issue.canceled_at && (
                            <span className="canceled-pill" title={t('Marked as canceled')}>
                              {t('Canceled')}
                            </span>
                          )}
                          {active && (
                            <span className="run-pill">
                              <Sparkles size={11} /> {t('Running')}
                            </span>
                          )}
                          <div className="card-actions">
                            {active && (
                              <button
                                className="icon-btn small"
                                draggable={false}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onCancelRun(issue.id);
                                }}
                                title={t('Stop Run')}
                                type="button"
                              >
                                <Square size={12} />
                              </button>
                            )}
                            <button
                              className="icon-btn small danger-hover"
                              draggable={false}
                              onClick={(event) => {
                                event.stopPropagation();
                                onDelete(issue);
                              }}
                              title={t('Delete task')}
                              type="button"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                        <h3 className="card-title">{issue.title}</h3>
                        {issue.project && (!project || issue.project.id !== project.id) && (
                          <span className="card-project">
                            <FolderKanban size={12} /> {projectDisplayName(issue.project, t)}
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
                            <span className="unassigned">{t('Unassigned')}</span>
                          )}
                          <span className="card-time">{timeAgo(issue.updated_at, locale)}</span>
                        </footer>
                      </article>
                    );
                  })}

                  {columnIssues.length === 0 && canCreate && (
                    <button className="column-empty" onClick={() => onNewIssue()} type="button">
                      <span className="empty-plus">+</span>
                      <span>{t('Add a task')}</span>
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {menu &&
        createPortal(
          (() => {
            const menuIssue = issues.find((item) => item.id === menu.issueId);
            if (!menuIssue) return null;
          const menuActive = Boolean(menuIssue.active_run && isActiveRunStatus(menuIssue.active_run.status));
          const canRun = menuIssue.status === 'todo' && !menuActive;
          const left = Math.min(menu.x, Math.max(8, window.innerWidth - 200));
          const top = Math.min(menu.y, Math.max(8, window.innerHeight - 230));
          const runAndClose = (fn: () => void) => () => {
            setMenu(null);
            fn();
          };
          return (
            <div
              className="context-menu"
              role="menu"
              style={{ left, top }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => event.preventDefault()}
            >
              <button
                className="context-menu-item"
                role="menuitem"
                onClick={runAndClose(() => onOpenIssue(menuIssue.id))}
                type="button"
              >
                <ArrowUpRight size={14} /> {t('Open task')}
              </button>
              {canRun && (
                <button
                  className="context-menu-item"
                  role="menuitem"
                  onClick={runAndClose(() => onStartRun(menuIssue.id))}
                  type="button"
                >
                  <Play size={14} /> {t('Run task')}
                </button>
              )}
              {menuActive && (
                <button
                  className="context-menu-item"
                  role="menuitem"
                  onClick={runAndClose(() => onCancelRun(menuIssue.id))}
                  type="button"
                >
                  <Square size={14} /> {t('Stop run')}
                </button>
              )}
              <div className="context-menu-sep" />
              {menuIssue.canceled_at ? (
                <button
                  className="context-menu-item"
                  role="menuitem"
                  onClick={runAndClose(() => onUncancelTask(menuIssue.id))}
                  type="button"
                >
                  <RotateCcw size={14} /> {t('Clear cancel mark')}
                </button>
              ) : (
                <button
                  className="context-menu-item"
                  role="menuitem"
                  onClick={runAndClose(() => onCancelTask(menuIssue.id))}
                  type="button"
                >
                  <Ban size={14} /> {t('Cancel task')}
                </button>
              )}
              <div className="context-menu-sep" />
              <button
                className="context-menu-item danger"
                role="menuitem"
                onClick={runAndClose(() => onDelete(menuIssue))}
                type="button"
              >
                <Trash2 size={14} /> {t('Delete task')}
              </button>
            </div>
            );
          })(),
          document.body,
        )}
    </div>
  );
}
