import { Activity, Bot, Check, Pencil, Plus, ShieldAlert, Sparkles, Trash2, Zap } from 'lucide-react';
import { initials, PROVIDER_LABEL, truncateMiddle } from '../lib/format';
import type { Agent, Issue, ProviderDetection } from '../lib/types';
import type { AgentFilter } from './Sidebar';

interface AgentsViewProps {
  agents: Agent[];
  providers: ProviderDetection[];
  issues: Issue[];
  filter: AgentFilter;
  onFilterChange: (filter: AgentFilter) => void;
  onNew: () => void;
  onManageSkills: () => void;
  onEdit: (agent: Agent) => void;
  onDelete: (agent: Agent) => void;
  onOpenIssue: (id: string) => void;
}

export function AgentsView({
  agents,
  providers,
  issues,
  filter,
  onFilterChange,
  onNew,
  onManageSkills,
  onEdit,
  onDelete,
  onOpenIssue,
}: AgentsViewProps) {
  const installedCount = providers.filter((p) => p.installed && p.id !== 'custom').length;
  const visibleAgents = agents.filter((agent) => {
    if (filter === 'working') return agent.status === 'working';
    if (filter === 'idle') return agent.status === 'idle';
    return true;
  });
  const filterLabel = filter === 'working' ? 'Working' : filter === 'idle' ? 'Idle' : 'All';

  return (
    <div className="view agents-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">Local Runtimes</div>
          <h1>Agent</h1>
          <p className="page-sub">
            Vendor-agnostic. Litecode drives the Agent Runtimes already installed and signed in on your machine.
          </p>
        </div>
        <div className="page-head-side">
          <div className="runtime-summary">
            <Activity size={15} />
            <span>{installedCount} Agent Runtime{installedCount === 1 ? '' : 's'} ready</span>
          </div>
          <button className="btn ghost" onClick={onManageSkills} type="button">
            <Sparkles size={15} /> Skills Library
          </button>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> New Agent
          </button>
        </div>
      </header>

      <section className="runtime-strip">
        <div className="section-label">Agent Runtime</div>
        <div className="runtime-grid">
          {providers.map((provider) => (
            <div key={provider.id} className={`runtime-chip ${provider.installed ? 'ready' : 'missing'}`} title={provider.path ?? provider.installHint}>
              <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
              <div className="runtime-chip-main">
                <div className="runtime-name">
                  {provider.displayName}
                  {provider.id === 'custom' && <span className="tiny-tag">Any command</span>}
                </div>
                <div className="runtime-meta">
                  {provider.installed ? (provider.version ? `v${provider.version}` : 'Configurable') : 'Not installed'}
                  {provider.path && ` · ${truncateMiddle(provider.path, 34)}`}
                </div>
              </div>
              {provider.installed && <Check size={14} className="runtime-check" />}
            </div>
          ))}
        </div>
      </section>

      {agents.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">
            <Bot size={34} strokeWidth={1.4} />
          </div>
          <h3>No Agents yet</h3>
          <p>Connect a local Claude Code / Codex / CodeBuddy / OpenCode runtime, or configure a custom command.</p>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> New Agent
          </button>
        </div>
      ) : visibleAgents.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">
            <Bot size={34} strokeWidth={1.4} />
          </div>
          <h3>No {filterLabel.toLowerCase()} Agents</h3>
          <p>Switch the filter in the sidebar to see other Agents.</p>
          <button className="btn ghost" onClick={() => onFilterChange('all')} type="button">
            View all Agents
          </button>
        </div>
      ) : (
        <div className="agent-grid">
          {visibleAgents.map((agent) => {
            const currentIssue = agent.current_issue_id ? issues.find((issue) => issue.id === agent.current_issue_id) : null;
            const provider = providers.find((item) => item.id === agent.provider);
            return (
              <article key={agent.id} className={`agent-card ${agent.status === 'working' ? 'working' : ''}`}>
                <div className="agent-card-head">
                  <div className={`avatar avatar-lg avatar-${agent.provider}`}>{initials(agent.name)}</div>
                  <div className="agent-card-title">
                    <h3>{agent.name}</h3>
                    <div className="agent-provider">
                      {PROVIDER_LABEL[agent.provider] ?? agent.provider}
                      {agent.model && <span className="agent-model"> · {agent.model}</span>}
                    </div>
                  </div>
                  <span className={`agent-status ${agent.status}`}>
                    <span className="status-dot" />
                    {agent.status === 'working' ? 'WORKING' : 'IDLE'}
                  </span>
                </div>

                <p className="agent-desc">{agent.description || 'This Agent has no description yet.'}</p>

                {agent.skills.length > 0 && (
                  <div className="agent-skill-chips">
                    {agent.skills.map((skill) => (
                      <span key={skill.id} className="skill-chip" title={skill.description || skill.name}>
                        <Sparkles size={11} /> {skill.name}
                      </span>
                    ))}
                  </div>
                )}

                {agent.status === 'working' && currentIssue && (
                  <button className="agent-current" onClick={() => onOpenIssue(currentIssue.id)} type="button">
                    <Zap size={13} />
                    Working on {currentIssue.identifier} · {currentIssue.title}
                  </button>
                )}

                <div className="agent-tags">
                  {agent.auto_approve ? (
                    <span className="tag warn">
                      <ShieldAlert size={12} /> Auto-approve tool calls
                    </span>
                  ) : (
                    <span className="tag">auto permission mode</span>
                  )}
                  {agent.provider === 'custom' && (
                    <span className="tag mono" title={agent.command}>
                      {truncateMiddle(agent.command || 'No command configured', 28)}
                    </span>
                  )}
                  {agent.args.length > 0 && <span className="tag">{agent.args.length} extra arg{agent.args.length === 1 ? '' : 's'}</span>}
                  {provider && !provider.installed && <span className="tag danger">Runtime not detected</span>}
                </div>

                <footer className="agent-card-foot">
                  <button className="text-btn" onClick={() => onEdit(agent)} type="button">
                    <Pencil size={13} /> Edit
                  </button>
                  <button className="text-btn danger-hover" onClick={() => onDelete(agent)} type="button">
                    <Trash2 size={13} /> Delete
                  </button>
                </footer>
              </article>
            );
          })}

          <button className="agent-card new-card" onClick={onNew} type="button">
            <div className="new-card-plus">+</div>
            <div className="new-card-title">New Agent</div>
            <div className="new-card-sub">Pick an Agent Runtime and give it a name</div>
          </button>
        </div>
      )}
    </div>
  );
}
