import { useState } from 'react';
import { ArrowRight, FolderGit2, FolderOpen, LayoutGrid, List, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Project } from '../lib/types';

type ProjectViewMode = 'card' | 'list';

interface ProjectsViewProps {
  projects: Project[];
  onNew: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onOpenBoard: (project: Project) => void;
  onOpenPath: (path: string) => void;
}

export function ProjectsView({ projects, onNew, onEdit, onDelete, onOpenBoard, onOpenPath }: ProjectsViewProps) {
  const [mode, setMode] = useState<ProjectViewMode>('card');

  return (
    <div className="view projects-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">Workspace</div>
          <h1>Projects</h1>
          <p className="page-sub">Each project groups tasks, a local workspace, and the Agents that work on them.</p>
        </div>
        <div className="page-head-side">
          <div className="project-view-toggle" role="group" aria-label="Project display mode">
            <button
              className={mode === 'card' ? 'active' : ''}
              onClick={() => setMode('card')}
              title="Card view"
              aria-label="Card view"
              aria-pressed={mode === 'card'}
              type="button"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              className={mode === 'list' ? 'active' : ''}
              onClick={() => setMode('list')}
              title="List view"
              aria-label="List view"
              aria-pressed={mode === 'list'}
              type="button"
            >
              <List size={15} />
            </button>
          </div>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> New Project
          </button>
        </div>
      </header>

      {projects.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">
            <FolderGit2 size={34} strokeWidth={1.4} />
          </div>
          <h3>No projects yet</h3>
          <p>Create your first project and choose a workspace folder — Agents will work right there.</p>
        </div>
      ) : mode === 'card' ? (
        <div className="project-grid">
          {projects.map((project, index) => {
            const done = Math.max(0, project.issue_count - project.open_count);
            const progress = project.issue_count ? Math.round((done / project.issue_count) * 100) : 0;
            return (
              <article key={project.id} className="project-card" onClick={() => onOpenBoard(project)}>
                <div className="project-card-top">
                  <span className="project-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="project-key-big">{project.key}</span>
                  <div className="project-actions">
                    <button
                      className="icon-btn small"
                      title="Edit project"
                      onClick={(event) => {
                        event.stopPropagation();
                        onEdit(project);
                      }}
                      type="button"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      className="icon-btn small danger-hover"
                      title="Delete project"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDelete(project);
                      }}
                      type="button"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <h2 className="project-name">{project.name}</h2>
                <p className="project-desc">{project.description || 'This project has no description yet.'}</p>

                <div className="project-repo">
                  <FolderGit2 size={14} />
                  {project.repo_path ? (
                    <>
                      <span className="project-repo-path" title={project.repo_path}>
                        {project.repo_path}
                      </span>
                      <button
                        className="text-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenPath(project.repo_path);
                        }}
                        type="button"
                      >
                        <FolderOpen size={13} /> Open
                      </button>
                    </>
                  ) : (
                    <span className="muted-note">Default workspace · Auto-created by Litecode</span>
                  )}
                </div>

                <div className="project-progress">
                  <div className="project-progress-head">
                    <span>
                      <strong>{project.open_count}</strong> open / {project.issue_count} total task{project.issue_count === 1 ? '' : 's'}
                    </span>
                    <span className="mono-dim">{progress}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="project-list">
          <div className="project-list-head">
            <span>Project</span>
            <span>Workspace</span>
            <span>Tasks</span>
            <span />
          </div>
          {projects.map((project) => {
            const done = Math.max(0, project.issue_count - project.open_count);
            const progress = project.issue_count ? Math.round((done / project.issue_count) * 100) : 0;
            return (
              <article key={project.id} className="project-row" onClick={() => onOpenBoard(project)}>
                <div className="project-row-main">
                  <div className="project-row-title">
                    <span className="project-row-key">{project.key}</span>
                    <h2 className="project-row-name">{project.name}</h2>
                  </div>
                  <p className="project-row-desc">{project.description || 'This project has no description yet.'}</p>
                </div>

                <div className="project-row-repo">
                  <FolderGit2 size={14} />
                  {project.repo_path ? (
                    <>
                      <span className="project-repo-path" title={project.repo_path}>
                        {project.repo_path}
                      </span>
                      <button
                        className="text-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenPath(project.repo_path);
                        }}
                        type="button"
                      >
                        <FolderOpen size={13} />
                      </button>
                    </>
                  ) : (
                    <span className="muted-note">Default workspace</span>
                  )}
                </div>

                <div className="project-row-progress">
                  <div className="project-progress-head">
                    <span>
                      <strong>{project.open_count}</strong> open / {project.issue_count} total
                    </span>
                    <span className="mono-dim">{progress}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${progress}%` }} />
                  </div>
                </div>

                <div className="project-actions project-row-actions">
                  <button
                    className="icon-btn small"
                    title="Open board"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenBoard(project);
                    }}
                    type="button"
                  >
                    <ArrowRight size={14} />
                  </button>
                  <button
                    className="icon-btn small"
                    title="Edit project"
                    onClick={(event) => {
                      event.stopPropagation();
                      onEdit(project);
                    }}
                    type="button"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn small danger-hover"
                    title="Delete project"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(project);
                    }}
                    type="button"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
