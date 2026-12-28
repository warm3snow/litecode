import { ArrowRight, FolderGit2, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Project } from '../lib/types';
import type { ProjectFilter } from './Sidebar';

interface ProjectsViewProps {
  projects: Project[];
  filter: ProjectFilter;
  onNew: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onOpenBoard: (project: Project) => void;
  onOpenPath: (path: string) => void;
}

export function ProjectsView({ projects, filter, onNew, onEdit, onDelete, onOpenBoard, onOpenPath }: ProjectsViewProps) {
  const visibleProjects = projects.filter((project) => {
    if (filter === 'bound') return Boolean(project.repo_path.trim());
    if (filter === 'workspace') return !project.repo_path.trim();
    return true;
  });
  const filterLabel = filter === 'bound' ? 'Bound directories' : filter === 'workspace' ? 'Internal workspace' : 'All projects';
  return (
    <div className="view projects-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">Workspace</div>
          <h1>Projects</h1>
          <p className="page-sub">Each project groups tasks, a local working directory, and the Agents that work on them.</p>
        </div>
        <div className="page-head-side">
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
          <p>Create your first project and point it at a local directory — Agents will work right there.</p>
        </div>
      ) : visibleProjects.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">
            <FolderGit2 size={34} strokeWidth={1.4} />
          </div>
          <h3>No projects in {filterLabel}</h3>
          <p>Switch to All projects in the sidebar to see everything.</p>
        </div>
      ) : (
        <div className="project-grid">
          {visibleProjects.map((project, index) => {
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
                    <span className="muted-note">No directory bound · Using workspace</span>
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

                <footer className="project-card-foot">
                  <span className="open-board">
                    Open Board <ArrowRight size={14} />
                  </span>
                </footer>
              </article>
            );
          })}

        </div>
      )}
    </div>
  );
}
