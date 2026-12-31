import { useEffect, useState } from 'react';
import { Bot, CalendarClock, Circle, Cpu, Folder, FolderKanban, Layers, LayoutGrid, Loader2, MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, Radio, RefreshCw, Settings2, Sparkles, Zap } from 'lucide-react';
import { isLocale, useI18n } from '../lib/i18n';
import { projectDisplayName, timeAgo } from '../lib/format';
import { LOCALES } from '../lib/locales';
import type { Agent, AppUpdateState, AssistantConversation, Automation, Project, ProviderDetection, Skill } from '../lib/types';
import { BrandMark } from './BrandMark';
import type { AssistantPane } from './AssistantPage';

export type View = 'board' | 'projects' | 'agents' | 'assistant';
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
  onNewProject: () => void;
  onManageSkills: () => void;
  onManageRuntimes: () => void;
  skillsPageOpen: boolean;
  runtimePageOpen: boolean;
  connected: boolean;
  version: string;
  dataDir: string;
  updateState: AppUpdateState;
  onCheckUpdate: () => void;
  onOpenDataDir: () => void;
  onOpenUrl: (url: string) => void;
  assistantConversations: AssistantConversation[];
  selectedConversationId: string | null;
  assistantPane: AssistantPane;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  automations: Automation[];
  selectedAutomationId: string | null;
  onSelectAutomation: (id: string) => void;
  onNewAutomation: () => void;
  onOpenAssistantSettings: () => void;
  defaultAgent: Agent | null;
}

const NAV: Array<{ id: View; label: string; icon: typeof LayoutGrid }> = [
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'agents', label: 'Agent', icon: Bot },
  { id: 'assistant', label: 'Assistant', icon: MessageSquare },
];

const VIEW_TITLE: Record<View, string> = {
  board: 'Projects',
  projects: 'Projects',
  agents: 'Agent',
  assistant: 'Assistant',
};

const VIEW_SUB: Record<View, string> = {
  board: 'Projects and their tasks',
  projects: 'Manage workspaces',
  agents: 'Agent Runtimes and execution status',
  assistant: 'Chats, automations, and settings',
};

function updateTitle(state: AppUpdateState, t: (source: string, params?: Record<string, string | number>) => string): string {
  switch (state.kind) {
    case 'idle':
      return t('Check for updates');
    case 'checking':
      return t('Checking for updates…');
    case 'downloading':
      return t('Downloading v{version}… {percent}%', { version: state.version, percent: state.percent });
    case 'installing':
      return t('Installing v{version}…', { version: state.version });
    case 'restarting':
      return t('Restarting Litecode…');
  }
}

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
  onNewProject,
  onManageSkills,
  onManageRuntimes,
  skillsPageOpen,
  runtimePageOpen,
  connected,
  version,
  dataDir,
  updateState,
  onCheckUpdate,
  onOpenDataDir,
  onOpenUrl,
  assistantConversations,
  selectedConversationId,
  assistantPane,
  onSelectConversation,
  onNewConversation,
  automations,
  selectedAutomationId,
  onSelectAutomation,
  onNewAutomation,
  onOpenAssistantSettings,
  defaultAgent,
}: SidebarProps) {
  const { locale, setLocale, t } = useI18n();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('litecode.sidebar.collapsed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('litecode.sidebar.collapsed', collapsed ? '1' : '0');
    } catch {
      /* storage may be unavailable */
    }
  }, [collapsed]);

  const openTotal = projects.reduce((sum, project) => sum + project.open_count, 0);
  const workingCount = agents.filter((agent) => agent.status === 'working').length;
  const idleCount = agents.length - workingCount;
  const autoProviders = providers.filter((provider) => !provider.manual && provider.id !== 'custom');
  const installedRuntimeCount = autoProviders.filter((provider) => provider.installed).length;
  const filters: Array<{ id: AgentFilter; label: string; count: number; icon: typeof Bot }> = [
    { id: 'all', label: t('All Agents'), count: agents.length, icon: Bot },
    { id: 'working', label: t('Working'), count: workingCount, icon: Zap },
    { id: 'idle', label: t('Idle'), count: idleCount, icon: Circle },
  ];

  return (
    <aside className="shell-side">
      <nav className="rail" aria-label={t('Main navigation')}>
        <div className="rail-brand" title="Litecode">
          <BrandMark size={34} />
        </div>
        <div className="rail-nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = item.id === view || (item.id === 'projects' && view === 'board');
            return (
              <button
                key={item.id}
                className={`rail-item ${active ? 'active' : ''}`}
                data-tour={`nav-${item.id}`}
                onClick={() => onView(item.id)}
                title={t(item.label)}
                type="button"
              >
                <span className="rail-icon">
                  <Icon size={19} strokeWidth={1.8} />
                </span>
                <span className="rail-label">{t(item.label)}</span>
              </button>
            );
          })}
        </div>
        <div className="rail-foot">
          <button
            className="rail-status"
            onClick={onOpenDataDir}
            title={connected ? t('Local daemon online · Click to open data directory') : t('Reconnecting to local daemon · Click to open data directory')}
            type="button"
          >
            <span className={`status-dot ${connected ? 'online' : 'offline'}`} />
            <span className="rail-label">{t('Local')}</span>
          </button>
        </div>
      </nav>

      {collapsed ? (
        <div className="sidebar-collapsed">
          <button
            className="sidebar-expand-btn"
            onClick={() => setCollapsed(false)}
            title={t('Expand sidebar')}
            aria-label={t('Expand sidebar')}
            type="button"
          >
            <PanelLeftOpen size={15} />
          </button>
        </div>
      ) : (
      <div className="sidebar">
        <div className="sidebar-head">
          <div className="sidebar-head-main">
            <div className="sidebar-title">{t(VIEW_TITLE[view])}</div>
            <div className="sidebar-sub">{t(VIEW_SUB[view])}</div>
          </div>
          <button
            className="sidebar-toggle"
            onClick={() => setCollapsed(true)}
            title={t('Collapse sidebar')}
            aria-label={t('Collapse sidebar')}
            type="button"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>

        {(view === 'board' || view === 'projects') && (
          <>
            <div className="side-section">
              <div className="side-label-row">
                <span className="side-label">{t('Views')}</span>
              </div>
              <button
                className={`project-link ${view === 'board' && selectedProjectId === null ? 'active' : ''}`}
                onClick={() => onSelectProject(null)}
                type="button"
              >
                <Layers size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">{t('All Tasks')}</span>
                <span className="project-count">{openTotal}</span>
              </button>
            </div>
            <div className="side-section side-grow">
              <div className="side-label-row">
                <span className="side-label">{t('Projects')}</span>
                <button className="mini-btn" onClick={onNewProject} title={t('New project')} type="button">
                  <Plus size={14} />
                </button>
              </div>
              {projects.map((project) => (
                <button
                  key={project.id}
                  className={`project-link ${view === 'board' && selectedProjectId === project.id ? 'active' : ''}`}
                  onClick={() => onSelectProject(project.id)}
                  type="button"
                >
                  <Folder size={15} strokeWidth={1.8} className="project-icon" />
                  <span className="project-link-name">{projectDisplayName(project, t)}</span>
                  <span className="project-count">{project.open_count}</span>
                </button>
              ))}
              {projects.length === 0 && <div className="side-empty">{t('No projects yet. Create one first.')}</div>}
            </div>
          </>
        )}

        {view === 'agents' && (
          <>
            <div className="side-section">
              <div className="side-label-row">
                <span className="side-label">{t('Filter')}</span>
                <button className="mini-btn" onClick={onNewAgent} title={t('New Agent')} type="button">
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
                <span className="side-label">{t('Dependencies')}</span>
              </div>
              <button
                className={`project-link ${runtimePageOpen ? 'active' : ''}`}
                onClick={onManageRuntimes}
                title={t('View Agent Runtime list')}
                type="button"
              >
                <Cpu size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">{t('Agent Runtime')}</span>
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
                <span className="project-link-name">{t('Skills Library')}</span>
                <span className="project-count">{skills.length}</span>
              </button>
            </div>
          </>
        )}

        {view === 'assistant' && (
          <>
            <div className="side-section assistant-conversations-section">
              <div className="side-label-row">
                <span className="side-label">{t('Conversations')}</span>
                <button className="mini-btn" onClick={onNewConversation} title={t('New conversation')} type="button">
                  <Plus size={14} />
                </button>
              </div>
              {assistantConversations.length === 0 ? (
                <div className="side-empty">{t('No conversations yet.')}</div>
              ) : (
                assistantConversations.map((conversation) => (
                  <button
                    key={conversation.id}
                    className={`project-link assistant-conversation-link ${assistantPane === 'chat' && selectedConversationId === conversation.id ? 'active' : ''}`}
                    onClick={() => onSelectConversation(conversation.id)}
                    title={conversation.title}
                    type="button"
                  >
                    <MessageSquare size={15} strokeWidth={1.8} className="project-icon" />
                    <span className="project-link-name">{conversation.title}</span>
                    <span className="project-count">{timeAgo(conversation.updated_at, locale)}</span>
                  </button>
                ))
              )}
            </div>

            <div className="side-section side-grow">
              <div className="side-label-row">
                <span className="side-label">{t('Automations')}</span>
                <button className="mini-btn" onClick={onNewAutomation} title={t('New automation')} type="button">
                  <Plus size={14} />
                </button>
              </div>
              {automations.length === 0 ? (
                <div className="side-empty">
                  {t('No automations yet. Create one here or ask the Assistant in chat.')}
                </div>
              ) : (
                automations.map((automation) => (
                  <button
                    key={automation.id}
                    className={`project-link ${assistantPane === 'automation' && selectedAutomationId === automation.id ? 'active' : ''}`}
                    onClick={() => onSelectAutomation(automation.id)}
                    title={automation.name}
                    type="button"
                  >
                    <CalendarClock size={15} strokeWidth={1.8} className="project-icon" />
                    <span className="project-link-name">{automation.name}</span>
                    <span className={`automation-side-dot ${automation.enabled ? 'on' : 'off'}`} />
                  </button>
                ))
              )}
            </div>

            <div className="side-section side-deps-section">
              <div className="side-label-row">
                <span className="side-label">{t('Settings')}</span>
              </div>
              <button
                className={`project-link ${assistantPane === 'settings' ? 'active' : ''}`}
                onClick={onOpenAssistantSettings}
                type="button"
              >
                <Settings2 size={15} strokeWidth={1.8} className="project-icon" />
                <span className="project-link-name">{t('Assistant settings')}</span>
              </button>
              <div className="side-empty assistant-default-note">
                {defaultAgent
                  ? t('Default Agent: {name}', { name: defaultAgent.name })
                  : t('No default Agent yet')}
              </div>
            </div>
          </>
        )}

        <div className="sidebar-foot">
          <div className="daemon-card">
            <div className="daemon-row">
              <button
                className="daemon-open"
                onClick={onOpenDataDir}
                title={dataDir || t('Data directory')}
                type="button"
              >
                <span className={`status-dot ${connected ? 'online' : 'offline'}`} />
                <span className="daemon-title">{connected ? t('Daemon online') : t('Reconnecting…')}</span>
              </button>
              <span className="daemon-ver">v{version || '…'}</span>
              <button
                className={`update-trigger ${updateState.kind === 'idle' ? '' : 'active'}`}
                onClick={onCheckUpdate}
                disabled={updateState.kind !== 'idle'}
                title={updateTitle(updateState, t)}
                aria-label={updateTitle(updateState, t)}
                type="button"
              >
                {updateState.kind === 'idle' ? (
                  <RefreshCw size={12} strokeWidth={2} />
                ) : (
                  <Loader2 size={12} className="spin" />
                )}
              </button>
            </div>
            {updateState.kind === 'downloading' && (
              <div className="daemon-update-progress">
                <span className="update-progress-track">
                  <span
                    className="update-progress-fill"
                    style={{ width: `${Math.max(2, updateState.percent)}%` }}
                  />
                </span>
                <span className="update-progress-text">{updateState.percent}%</span>
              </div>
            )}
            <button
              className="daemon-meta daemon-meta-btn"
              onClick={onOpenDataDir}
              title={dataDir || t('Data directory')}
              type="button"
            >
              <Radio size={12} />
              <span>{dataDir ? dataDir.replace(/^\/Users\/[^/]+/, '~') : t('Local data')}</span>
            </button>
          </div>
          <div className="sidebar-social-row">
            <span className="sidebar-social-note">{t('MIT licensed')}</span>
            <select
              className="lang-select"
              value={locale}
              onChange={(event) => {
                if (isLocale(event.target.value)) setLocale(event.target.value);
              }}
              title={t('Language')}
              aria-label={t('Language')}
            >
              {LOCALES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
            <div className="social-links">
              <button
                className="social-link"
                onClick={() => onOpenUrl('https://github.com/warm3snow/litecode')}
                title={t('Star Litecode on GitHub')}
                aria-label={t('Star Litecode on GitHub')}
                type="button"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>
                </svg>
              </button>
              <button
                className="social-link"
                onClick={() => onOpenUrl('https://x.com/warm2snow')}
                title={t('Follow on X')}
                aria-label={t('Follow on X')}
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
      )}
    </aside>
  );
}
