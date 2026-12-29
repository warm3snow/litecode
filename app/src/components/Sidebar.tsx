import { Bot, Circle, Cpu, Folder, FolderKanban, Layers, LayoutGrid, Plus, Radio, Sparkles, Zap } from 'lucide-react';
import type { Agent, Project, ProviderDetection, Skill } from '../lib/types';
import { BrandMark } from './BrandMark';

export type View = 'board' | 'projects' | 'agents';
export type AgentFilter = 'all' | 'working' | 'idle';
export type ProjectFilter = 'all' | 'bound' | 'workspace';

interface SidebarProps {
  view: View;
  onView: (view: View) => void;
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  agents: Agent[];
  providers: ProviderDetection[];
  skills: Skill[];
  projectFilter: ProjectFilter;
  onProjectFilterChange: (filter: ProjectFilter) => void;
  agentFilter: AgentFilter;
  onAgentFilter: (filter: AgentFilter) => void;
  onNewAgent: () => void;
  onManageSkills: () => void;
  onManageRuntimes: () => void;
  skillsPageOpen: boolean;
  runtimePageOpen: boolean;
  connected: boolean;
  version: string;
  dataDir: string;
  onOpenDataDir: () => void;
  onOpenUrl: (url: string) => void;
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
  projectFilter,
  onProjectFilterChange,
  agentFilter,
  onAgentFilter,
  onNewAgent,
  onManageSkills,
  onManageRuntimes,
  skillsPageOpen,
  runtimePageOpen,
  connected,
  version,
  dataDir,
  onOpenDataDir,
  onOpenUrl,
}: SidebarProps) {
  const openTotal = projects.reduce((sum, project) => sum + project.open_count, 0);
  const linkedCount = projects.filter((project) => project.repo_path.trim()).length;
  const workingCount = agents.filter((agent) => agent.status === 'working').length;
  const idleCount = agents.length - workingCount;
  const autoProviders = providers.filter((provider) => !provider.manual && provider.id !== 'custom');
  const installedRuntimeCount = autoProviders.filter((provider) => provider.installed).length;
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
          <>
            <div className="side-section">
              <div className="side-label-row">
                <span className="side-label">Views</span>
              </div>
              <button
                className={`project-link ${projectFilter === 'all' ? 'active' : ''}`}
                onClick={() => onProjectFilterChange('all')}
                type="button"
              >
                <FolderKanban size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">All projects</span>
                <span className="project-count">{projects.length}</span>
              </button>
              <button
                className={`project-link ${projectFilter === 'bound' ? 'active' : ''}`}
                onClick={() => onProjectFilterChange('bound')}
                title="Projects bound to a local folder you chose"
                type="button"
              >
                <Folder size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">Bound directories</span>
                <span className="project-count">{linkedCount}</span>
              </button>
              <button
                className={`project-link ${projectFilter === 'workspace' ? 'active' : ''}`}
                onClick={() => onProjectFilterChange('workspace')}
                title="Projects using Litecode's auto-created internal workspace"
                type="button"
              >
                <Layers size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">Internal workspace</span>
                <span className="project-count">{projects.length - linkedCount}</span>
              </button>
            </div>
            <div className="side-section side-grow">
              <div className="side-tip">
                <strong>Bound directories</strong>: projects linked to a folder you choose on disk.
                <br />
                <strong>Internal workspace</strong>: projects without a bound folder; Litecode auto-creates
                ~/.litecode/workspaces/&lt;project-id&gt;.
              </div>
            </div>
          </>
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
            <div className="side-grow" />
            <div className="side-section side-deps-section">
              <div className="side-label-row">
                <span className="side-label">Dependencies</span>
              </div>
              <button
                className={`project-link ${runtimePageOpen ? 'active' : ''}`}
                onClick={onManageRuntimes}
                title="View Agent Runtime list"
                type="button"
              >
                <Cpu size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">Agent Runtime</span>
                <span className="project-count">
                  {installedRuntimeCount}/{autoProviders.length}
                </span>
              </button>
              <button
                className={`project-link ${skillsPageOpen ? 'active' : ''}`}
                onClick={onManageSkills}
                type="button"
              >
                <Sparkles size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">Skills Library</span>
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
          <div className="sidebar-social-row">
            <span className="sidebar-social-note">MIT licensed</span>
            <div className="social-links">
              <button
                className="social-link"
                onClick={() => onOpenUrl('https://github.com/warm3snow/litecode')}
                title="Star Litecode on GitHub"
                aria-label="Star Litecode on GitHub"
                type="button"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>
                </svg>
              </button>
              <button
                className="social-link"
                onClick={() => onOpenUrl('https://x.com/warm2snow')}
                title="Follow on X"
                aria-label="Follow on X"
                type="button"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
