import { Activity, Bot, Check, Pencil, Plus, ShieldAlert, Sparkles, Star, Trash2, Zap } from 'lucide-react';
import { useI18n } from '../lib/i18n';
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
  onEdit: (agent: Agent) => void;
  onDelete: (agent: Agent) => void;
  onSetDefault: (agent: Agent) => void;
  onOpenIssue: (id: string) => void;
}

export function AgentsView({
  agents,
  providers,
  issues,
  filter,
  onFilterChange,
  onNew,
  onEdit,
  onDelete,
  onSetDefault,
  onOpenIssue,
}: AgentsViewProps) {
  const { t } = useI18n();
  const defaultAgentId = agents.find((agent) => agent.is_default)?.id ?? agents[0]?.id ?? null;
  const autoProviders = providers.filter((p) => !p.manual && p.id !== 'custom');
  const installedCount = autoProviders.filter((p) => p.installed).length;
  const readyProviders = providers.filter((p) => p.installed && p.id !== 'custom');
  const visibleAgents = agents.filter((agent) => {
    if (filter === 'working') return agent.status === 'working';
    if (filter === 'idle') return agent.status === 'idle';
    return true;
  });

  return (
    <div className="view agents-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">{t('Local Runtimes')}</div>
          <h1>{t('Agent')}</h1>
          <p className="page-sub">
            {t('Vendor-agnostic. Litecode drives the Agent Runtimes already installed and signed in on your machine.')}
          </p>
        </div>
        <div className="page-head-side">
          <div className="runtime-summary">
            <Activity size={15} />
            <span>{installedCount === 1 ? t('{count} Agent Runtime ready', { count: installedCount }) : t('{count} Agent Runtimes ready', { count: installedCount })}</span>
          </div>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> {t('New Agent')}
          </button>
        </div>
      </header>

      <section className="runtime-strip">
        <div className="section-label">{t('Agent Runtime')}</div>
        <div className="runtime-grid">
          {readyProviders.map((provider) => (
            <div key={provider.id} className={`runtime-chip ${provider.installed ? 'ready' : 'missing'}`} title={provider.path ?? provider.installHint}>
              <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
              <div className="runtime-chip-main">
                <div className="runtime-name">
                  {provider.displayName}
                  {provider.manual && <span className="tiny-tag">{t('Manual')}</span>}
                </div>
                <div className="runtime-meta">
                  {provider.installed ? (provider.version ? `v${provider.version}` : t('Configurable')) : t('Not installed')}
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
          <h3>{t('No Agents yet')}</h3>
          <p>{t('Connect a local Agent Runtime, or add a custom runtime on the Agent Runtime page.')}</p>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> {t('New Agent')}
          </button>
        </div>
      ) : visibleAgents.length === 0 ? (
        <div className="empty-panel">
          <div className="empty-glyph">
            <Bot size={34} strokeWidth={1.4} />
          </div>
          <h3>{t('No Agents match this filter')}</h3>
          <p>{t('Switch the filter in the sidebar to see other Agents.')}</p>
          <button className="btn ghost" onClick={() => onFilterChange('all')} type="button">
            {t('View all Agents')}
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
                    {agent.status === 'working' ? t('WORKING') : t('IDLE')}
                  </span>
                </div>

                <p className="agent-desc">{agent.description || t('This Agent has no description yet.')}</p>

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
                    {t('Working on {identifier} · {title}', { identifier: currentIssue.identifier, title: currentIssue.title })}
                  </button>
                )}

                <div className="agent-tags">
                  {agent.id === defaultAgentId && (
                    <span className="tag default-tag">
                      <Star size={12} /> {t('Default Agent')}
                    </span>
                  )}
                  {agent.auto_approve ? (
                    <span className="tag warn">
                      <ShieldAlert size={12} /> {t('Auto-approve tool calls')}
                    </span>
                  ) : (
                    <span className="tag">{t('auto permission mode')}</span>
                  )}
                  {agent.provider === 'custom' && (
                    <span className="tag mono" title={agent.command}>
                      {truncateMiddle(agent.command || t('No command configured'), 28)}
                    </span>
                  )}
                  {agent.args.length > 0 && <span className="tag">{agent.args.length === 1 ? t('{count} extra arg', { count: agent.args.length }) : t('{count} extra args', { count: agent.args.length })}</span>}
                  {provider && !provider.installed && <span className="tag danger">{t('Runtime not detected')}</span>}
                </div>

                <footer className="agent-card-foot">
                  <div className="agent-card-actions">
                    <button className="text-btn" onClick={() => onEdit(agent)} type="button">
                      <Pencil size={13} /> {t('Edit')}
                    </button>
                    {!agent.is_default && (
                      <button className="text-btn" onClick={() => onSetDefault(agent)} type="button">
                        <Star size={13} /> {t('Set as default')}
                      </button>
                    )}
                    <button className="text-btn danger-hover" onClick={() => onDelete(agent)} type="button">
                      <Trash2 size={13} /> {t('Delete')}
                    </button>
                  </div>
                </footer>
              </article>
            );
          })}

          <button className="agent-card new-card" onClick={onNew} type="button">
            <div className="new-card-plus">+</div>
            <div className="new-card-title">{t('New Agent')}</div>
            <div className="new-card-sub">{t('Pick an Agent Runtime and give it a name')}</div>
          </button>
        </div>
      )}
    </div>
  );
}
