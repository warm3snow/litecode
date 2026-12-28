import { Bot, FolderKanban, LayoutGrid, Plus, Radio } from 'lucide-react';
import type { Project } from '../lib/types';
import { BrandMark } from './BrandMark';

export type View = 'board' | 'projects' | 'agents';

interface SidebarProps {
  view: View;
  onView: (view: View) => void;
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  connected: boolean;
  version: string;
  dataDir: string;
  onOpenDataDir: () => void;
  onNewProject: () => void;
}

const NAV: Array<{ id: View; label: string; en: string; icon: typeof LayoutGrid }> = [
  { id: 'board', label: '任务看板', en: 'BOARD', icon: LayoutGrid },
  { id: 'projects', label: '项目', en: 'PROJECTS', icon: FolderKanban },
  { id: 'agents', label: 'Agent', en: 'AGENTS', icon: Bot },
];

export function Sidebar({
  view,
  onView,
  projects,
  selectedProjectId,
  onSelectProject,
  connected,
  version,
  dataDir,
  onOpenDataDir,
  onNewProject,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <BrandMark size={38} />
        <div>
          <div className="brand-name">Litecode</div>
          <div className="brand-sub">PERSONAL CODE DESK</div>
        </div>
      </div>

      <nav className="nav">
        <div className="side-label">工作台 / WORKBENCH</div>
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              className={`nav-item ${active ? 'active' : ''}`}
              onClick={() => onView(item.id)}
              type="button"
            >
              <Icon size={17} strokeWidth={1.8} />
              <span className="nav-label">{item.label}</span>
              <span className="nav-en">{item.en}</span>
            </button>
          );
        })}
      </nav>

      <div className="side-projects">
        <div className="side-label-row">
          <span className="side-label">项目 / PROJECTS</span>
          <button className="mini-btn" onClick={onNewProject} title="新建项目" type="button">
            <Plus size={13} />
          </button>
        </div>
        <button
          className={`project-link ${selectedProjectId === null ? 'active' : ''}`}
          onClick={() => {
            onSelectProject(null);
            onView('board');
          }}
          type="button"
        >
          <span className="project-key all">ALL</span>
          <span className="project-link-name">全部任务</span>
        </button>
        {projects.map((project) => (
          <button
            key={project.id}
            className={`project-link ${selectedProjectId === project.id ? 'active' : ''}`}
            onClick={() => {
              onSelectProject(project.id);
              onView('board');
            }}
            type="button"
          >
            <span className="project-key">{project.key}</span>
            <span className="project-link-name">{project.name}</span>
            <span className="project-count">{project.open_count}</span>
          </button>
        ))}
        {projects.length === 0 && <div className="side-empty">还没有项目，先建一个。</div>}
      </div>

      <div className="sidebar-foot">
        <button className="daemon-card" onClick={onOpenDataDir} title={dataDir || '数据目录'} type="button">
          <div className="daemon-row">
            <span className={`status-dot ${connected ? 'online' : 'offline'}`} />
            <span className="daemon-title">{connected ? 'DAEMON ONLINE' : 'RECONNECTING'}</span>
            <span className="daemon-ver">v{version || '…'}</span>
          </div>
          <div className="daemon-meta">
            <Radio size={12} />
            <span>{dataDir ? dataDir.replace(/^\/Users\/[^/]+/, '~') : '本地数据'}</span>
          </div>
        </button>
      </div>
    </aside>
  );
}
