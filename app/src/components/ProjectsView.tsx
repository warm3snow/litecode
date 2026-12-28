import { ArrowRight, FolderGit2, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Project } from '../lib/types';

interface ProjectsViewProps {
  projects: Project[];
  onNew: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onOpenBoard: (project: Project) => void;
  onOpenPath: (path: string) => void;
}

export function ProjectsView({ projects, onNew, onEdit, onDelete, onOpenBoard, onOpenPath }: ProjectsViewProps) {
  return (
    <div className="view projects-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">PROJECTS / WORKSPACES</div>
          <h1>项目</h1>
          <p className="page-sub">每个项目是一组 Issue、一个代码目录和愿意为它干活的 Agent。</p>
        </div>
        <div className="page-head-side">
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> 新建项目
          </button>
        </div>
      </header>

      {projects.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">∅</div>
          <h3>还没有项目</h3>
          <p>创建第一个项目，把本地代码目录挂上来，Agent 就会在那个目录里工作。</p>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> 新建项目
          </button>
        </div>
      ) : (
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
                      title="编辑项目"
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
                      title="删除项目"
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
                <p className="project-desc">{project.description || '这个项目还没有描述。'}</p>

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
                        <FolderOpen size={13} /> 打开
                      </button>
                    </>
                  ) : (
                    <span className="muted-note">未绑定目录 · 使用内部工作区</span>
                  )}
                </div>

                <div className="project-progress">
                  <div className="project-progress-head">
                    <span>
                      <strong>{project.open_count}</strong> 个进行中 / 共 {project.issue_count} 个 Issue
                    </span>
                    <span className="mono-dim">{progress}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${progress}%` }} />
                  </div>
                </div>

                <footer className="project-card-foot">
                  <span className="open-board">
                    打开看板 <ArrowRight size={14} />
                  </span>
                </footer>
              </article>
            );
          })}

          <button className="project-card new-card" onClick={onNew} type="button">
            <div className="new-card-plus">+</div>
            <div className="new-card-title">新建项目</div>
            <div className="new-card-sub">绑定一个本地代码目录</div>
          </button>
        </div>
      )}
    </div>
  );
}
