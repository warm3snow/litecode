import { Bot, Circle, Folder, FolderKanban, Layers, LayoutGrid, Plus, Radio, Sparkles, Zap } from 'lucide-react';
import type { Agent, Project, ProviderDetection, Skill } from '../lib/types';
import { BrandMark } from './BrandMark';

export type View = 'board' | 'projects' | 'agents';
export type AgentFilter = 'all' | 'working' | 'idle';

interface SidebarProps {
  view: View;
  onView: (view: View) => void;
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  agents: Agent[];
  providers: ProviderDetection[];
  skills: Skill[];
  agentFilter: AgentFilter;
  onAgentFilter: (filter: AgentFilter) => void;
  onNewAgent: () => void;
  onManageSkills: () => void;
  connected: boolean;
  version: string;
  dataDir: string;
  onOpenDataDir: () => void;
}

const NAV: Array<{ id: View; label: string; icon: typeof LayoutGrid }> = [
  { id: 'board', label: 'Tasks', icon: LayoutGrid },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'agents', label: 'Agent', icon: Bot },
];

const VIEW_TITLE: Record<View, string> = {
  board: 'Tasks',
  projects: 'Projects',
  agents: 'Agent',
};

const VIEW_SUB: Record<View, string> = {
  board: 'Filter tasks by project',
  projects: 'Manage working directories',
  agents: 'Agent Runtimes and execution status',
};

export function Sidebar({
  view,
  onView,
  projects,
  selectedProjectId,
  onSelectProject,
  agents,
  providers,
  skills,
  agentFilter,
  onAgentFilter,
  onNewAgent,
  onManageSkills,
  connected,
  version,
  dataDir,
  onOpenDataDir,
}: SidebarProps) {
  const openTotal = projects.reduce((sum, project) => sum + project.open_count, 0);
  const linkedCount = projects.filter((project) => project.repo_path.trim()).length;
  const workingCount = agents.filter((agent) => agent.status === 'working').length;
  const idleCount = agents.length - workingCount;
  const filters: Array<{ id: AgentFilter; label: string; count: number; icon: typeof Bot }> = [
    { id: 'all', label: 'All Agents', count: agents.length, icon: Bot },
    { id: 'working', label: 'Working', count: workingCount, icon: Zap },
    { id: 'idle', label: 'Idle', count: idleCount, icon: Circle },
  ];

  return (
    <aside className="shell-side">
      <nav className="rail" aria-label="Main navigation">
        <div className="rail-brand" title="Litecode">
          <BrandMark size={34} />
        </div>
        <div className="rail-nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                className={`rail-item ${active ? 'active' : ''}`}
                onClick={() => onView(item.id)}
                title={item.label}
                type="button"
              >
                <span className="rail-icon">
                  <Icon size={19} strokeWidth={1.8} />
                </span>
                <span className="rail-label">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="rail-foot">
          <button
            className="rail-status"
            onClick={onOpenDataDir}
            title={`${connected ? 'Local daemon online' : 'Reconnecting to local daemon'} · Click to open data directory`}
            type="button"
          >
            <span className={`status-dot ${connected ? 'online' : 'offline'}`} />
            <span className="rail-label">Local</span>
          </button>
        </div>
      </nav>

      <div className="sidebar">
        <div className="sidebar-head">
          <div className="sidebar-title">{VIEW_TITLE[view]}</div>
          <div className="sidebar-sub">{VIEW_SUB[view]}</div>
        </div>

        {view === 'board' && (
          <>
            <div className="side-section">
              <div className="side-label-row">
                <span className="side-label">Views</span>
              </div>
              <button
                className={`project-link ${selectedProjectId === null ? 'active' : ''}`}
                onClick={() => onSelectProject(null)}
                type="button"
              >
                <Layers size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">All Tasks</span>
                <span className="project-count">{openTotal}</span>
              </button>
            </div>
            <div className="side-section side-grow">
              <div className="side-label-row">
                <span className="side-label">Projects</span>
              </div>
              {projects.map((project) => (
                <button
                  key={project.id}
                  className={`project-link ${selectedProjectId === project.id ? 'active' : ''}`}
                  onClick={() => onSelectProject(project.id)}
                  type="button"
                >
                  <Folder size={15} strokeWidth={1.8} className="project-icon" />
                  <span className="project-link-name">{project.name}</span>
                  <span className="project-count">{project.open_count}</span>
                </button>
              ))}
              {projects.length === 0 && <div className="side-empty">No projects yet. Create one first.</div>}
            </div>
          </>
        )}

        {view === 'projects' && (
          <div className="side-section side-grow">
            <div className="side-label-row">
              <span className="side-label">Overview</span>
            </div>
            <div className="side-stat-list">
              <div className="side-stat-row">
                <span>All projects</span>
                <strong>{projects.length}</strong>
              </div>
              <div className="side-stat-row">
                <span>Bound directories</span>
                <strong>{linkedCount}</strong>
              </div>
              <div className="side-stat-row">
                <span>Using workspace</span>
                <strong>{projects.length - linkedCount}</strong>
              </div>
            </div>
            <div className="side-tip">Edit details, bind a local directory, or open a project board from the cards on the right.</div>
          </div>
        )}

        {view === 'agents' && (
          <>
            <div className="side-section">
              <div className="side-label-row">
                <span className="side-label">Filter</span>
                <button className="mini-btn" onClick={onNewAgent} title="New Agent" type="button">
                  <Plus size={14} />
                </button>
              </div>
              {filters.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    className={`project-link ${agentFilter === item.id ? 'active' : ''}`}
                    onClick={() => onAgentFilter(item.id)}
                    type="button"
                  >
                    <Icon size={15} strokeWidth={1.8} className="project-icon" />
                    <span className="project-link-name">{item.label}</span>
                    <span className="project-count">{item.count}</span>
                  </button>
                );
              })}
            </div>
            <div className="side-section side-grow">
              <div className="side-label-row">
                <span className="side-label">Agent Runtime</span>
              </div>
              {providers.map((provider) => (
                <div
                  key={provider.id}
                  className={`side-runtime-row ${provider.installed ? '' : 'missing'}`}
                  title={provider.path ?? provider.installHint}
                >
                  <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
                  <span className="side-runtime-name">{provider.displayName}</span>
                  <span className="side-runtime-meta">
                    {provider.installed ? (provider.version ? `v${provider.version}` : 'Configurable') : 'Not installed'}
                  </span>
                </div>
              ))}
            </div>
            <div className="side-section side-skills-section">
              <div className="side-label-row">
                <span className="side-label">Skills Library</span>
              </div>
              <button className="project-link" onClick={onManageSkills} type="button">
                <Sparkles size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">Open Skills Library</span>
                <span className="project-count">{skills.length}</span>
              </button>
            </div>
          </>
        )}

        <div className="sidebar-foot">
          <button className="daemon-card" onClick={onOpenDataDir} title={dataDir || 'Data directory'} type="button">
            <div className="daemon-row">
              <span className={`status-dot ${connected ? 'online' : 'offline'}`} />
              <span className="daemon-title">{connected ? 'Local daemon online' : 'Reconnecting to daemon'}</span>
              <span className="daemon-ver">v{version || '…'}</span>
            </div>
            <div className="daemon-meta">
              <Radio size={12} />
              <span>{dataDir ? dataDir.replace(/^\/Users\/[^/]+/, '~') : 'Local data'}</span>
            </div>
          </button>
        </div>
      </div>
    </aside>
  );
}
