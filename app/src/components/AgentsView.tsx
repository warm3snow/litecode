import { Activity, Bot, Check, Pencil, Plus, ShieldAlert, Trash2, Zap } from 'lucide-react';
import { initials, PROVIDER_LABEL, truncateMiddle } from '../lib/format';
import type { Agent, Issue, ProviderDetection } from '../lib/types';

interface AgentsViewProps {
  agents: Agent[];
  providers: ProviderDetection[];
  issues: Issue[];
  onNew: () => void;
  onEdit: (agent: Agent) => void;
  onDelete: (agent: Agent) => void;
  onOpenIssue: (id: string) => void;
}

export function AgentsView({ agents, providers, issues, onNew, onEdit, onDelete, onOpenIssue }: AgentsViewProps) {
  const installedCount = providers.filter((p) => p.installed && p.id !== 'custom' && p.id !== 'demo').length;

  return (
    <div className="view agents-view">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">AGENTS / LOCAL RUNTIMES</div>
          <h1>Agent</h1>
          <p className="page-sub">
            不绑定模型厂商。Litecode 驱动你本机已经装好、登录好的 coding agent CLI。
          </p>
        </div>
        <div className="page-head-side">
          <div className="runtime-summary">
            <Activity size={15} />
            <span>{installedCount} 个本机 CLI 已就绪</span>
          </div>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> 新建 Agent
          </button>
        </div>
      </header>

      <section className="runtime-strip">
        <div className="section-label">本机探测 / DETECTED RUNTIMES</div>
        <div className="runtime-grid">
          {providers.map((provider) => (
            <div key={provider.id} className={`runtime-chip ${provider.installed ? 'ready' : 'missing'}`} title={provider.path ?? provider.installHint}>
              <span className={`status-dot ${provider.installed ? 'online' : 'offline'}`} />
              <div className="runtime-chip-main">
                <div className="runtime-name">
                  {provider.displayName}
                  {provider.id === 'demo' && <span className="tiny-tag">内置</span>}
                  {provider.id === 'custom' && <span className="tiny-tag">任意命令</span>}
                </div>
                <div className="runtime-meta">
                  {provider.installed
                    ? provider.version
                      ? `v${provider.version}`
                      : provider.id === 'demo'
                        ? '无需安装 · 本地模拟'
                        : '可配置'
                    : '未安装'}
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
          <h3>还没有 Agent</h3>
          <p>先建一个 Demo Agent 体验完整流程，或者接入本机的 Claude Code / Codex / CodeBuddy / OpenCode。</p>
          <button className="btn primary" onClick={onNew} type="button">
            <Plus size={16} /> 新建 Agent
          </button>
        </div>
      ) : (
        <div className="agent-grid">
          {agents.map((agent) => {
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

                <p className="agent-desc">{agent.description || '这个 Agent 还没有填写说明。'}</p>

                {agent.status === 'working' && currentIssue && (
                  <button className="agent-current" onClick={() => onOpenIssue(currentIssue.id)} type="button">
                    <Zap size={13} />
                    正在处理 {currentIssue.identifier} · {currentIssue.title}
                  </button>
                )}

                <div className="agent-tags">
                  {agent.auto_approve ? (
                    <span className="tag warn">
                      <ShieldAlert size={12} /> 自动批准工具调用
                    </span>
                  ) : (
                    <span className="tag">按 CLI 默认权限</span>
                  )}
                  {agent.provider === 'custom' && (
                    <span className="tag mono" title={agent.command}>
                      {truncateMiddle(agent.command || '未配置命令', 28)}
                    </span>
                  )}
                  {agent.args.length > 0 && <span className="tag">{agent.args.length} 个额外参数</span>}
                  {provider && !provider.installed && <span className="tag danger">本机未检测到 CLI</span>}
                </div>

                <footer className="agent-card-foot">
                  <button className="text-btn" onClick={() => onEdit(agent)} type="button">
                    <Pencil size={13} /> 编辑配置
                  </button>
                  <button className="text-btn danger-hover" onClick={() => onDelete(agent)} type="button">
                    <Trash2 size={13} /> 删除
                  </button>
                </footer>
              </article>
            );
          })}

          <button className="agent-card new-card" onClick={onNew} type="button">
            <div className="new-card-plus">+</div>
            <div className="new-card-title">新建 Agent</div>
            <div className="new-card-sub">选一个本机 CLI，起个名字</div>
          </button>
        </div>
      )}
    </div>
  );
}
