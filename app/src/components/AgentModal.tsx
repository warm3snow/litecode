import { useMemo, useState } from 'react';
import { Bot, Check, Save, ShieldAlert } from 'lucide-react';
import { parseLines, PROVIDER_LABEL, truncateMiddle } from '../lib/format';
import type { Agent, ProviderDetection } from '../lib/types';
import { Modal } from './Modal';

interface AgentModalProps {
  agent?: Agent | null;
  providers: ProviderDetection[];
  onClose: () => void;
  onSubmit: (input: {
    name: string;
    provider: string;
    model: string;
    command: string;
    args: string[];
    description: string;
    auto_approve: boolean;
  }) => Promise<void>;
}

export function AgentModal({ agent, providers, onClose, onSubmit }: AgentModalProps) {
  const editing = Boolean(agent);
  const defaultProvider = agent?.provider ?? providers.find((p) => p.installed && p.id !== 'custom' && p.id !== 'demo')?.id ?? 'demo';
  const [name, setName] = useState(agent?.name ?? '');
  const [provider, setProvider] = useState<string>(defaultProvider);
  const [model, setModel] = useState(agent?.model ?? '');
  const [command, setCommand] = useState(agent?.command ?? '');
  const [argsText, setArgsText] = useState((agent?.args ?? []).join('\n'));
  const [description, setDescription] = useState(agent?.description ?? '');
  const [autoApprove, setAutoApprove] = useState(agent?.auto_approve ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const selected = useMemo(() => providers.find((p) => p.id === provider), [providers, provider]);
  const providerOptions = useMemo(() => {
    return [...providers].sort((a, b) => Number(b.installed) - Number(a.installed));
  }, [providers]);

  const submit = async () => {
    if (!name.trim()) {
      setError('请填写 Agent 名称');
      return;
    }
    if (provider === 'custom' && !command.trim()) {
      setError('自定义命令需要填写可执行文件');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        name: name.trim(),
        provider,
        model: model.trim(),
        command: command.trim(),
        args: parseLines(argsText),
        description: description.trim(),
        auto_approve: autoApprove,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? '编辑 Agent' : '新建 Agent'}
      eyebrow={editing ? 'EDIT AGENT' : 'NEW AGENT / 给你的 CLI 起个名字'}
      onClose={onClose}
      width={660}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            取消
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? '保存中…' : editing ? '保存修改' : '创建 Agent'}
          </button>
        </>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {error && <div className="form-error">{error}</div>}

        <div className="form-row">
          <label className="field grow">
            <span className="field-label">名称 / NAME</span>
            <input
              className="input input-lg"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：Builder、Reviewer"
            />
          </label>
          <label className="field grow">
            <span className="field-label">模型 / MODEL（可选）</span>
            <input
              className="input input-lg mono-input"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="留空使用 CLI 默认模型"
              list="agent-model-options"
            />
            <datalist id="agent-model-options">
              {(selected?.models ?? []).map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
        </div>

        <div className="field">
          <span className="field-label">运行时 / PROVIDER</span>
          <div className="provider-grid">
            {providerOptions.map((item) => {
              const active = provider === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`provider-option ${active ? 'active' : ''} ${item.installed ? '' : 'missing'}`}
                  onClick={() => {
                    setProvider(item.id);
                    if (item.id !== provider) setModel('');
                  }}
                >
                  <span className={`status-dot ${item.installed ? 'online' : 'offline'}`} />
                  <span className="provider-option-name">{PROVIDER_LABEL[item.id] ?? item.displayName}</span>
                  <span className="provider-option-meta">
                    {item.installed
                      ? item.version
                        ? `v${item.version}`
                        : item.id === 'demo'
                          ? '内置'
                          : '可配置'
                      : '未安装'}
                  </span>
                  {active && <Check size={14} className="provider-option-check" />}
                </button>
              );
            })}
          </div>
        </div>

        {selected && (
          <div className={`provider-detail ${selected.installed ? '' : 'warn'}`}>
            <div className="provider-detail-main">{selected.description}</div>
            {selected.installed ? (
              selected.path ? (
                <div className="provider-detail-path" title={selected.path}>
                  {truncateMiddle(selected.path, 64)}
                </div>
              ) : null
            ) : (
              <div className="provider-detail-path">{selected.installHint}</div>
            )}
          </div>
        )}

        {provider === 'custom' && (
          <label className="field">
            <span className="field-label">命令 / COMMAND</span>
            <input
              className="input mono-input"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="/usr/local/bin/my-agent 或脚本路径"
            />
          </label>
        )}

        {provider !== 'demo' && (
          <label className="field">
            <span className="field-label">额外参数 / EXTRA ARGS（每行一个）</span>
            <textarea
              className="textarea mono-input"
              rows={provider === 'custom' ? 4 : 2}
              value={argsText}
              onChange={(event) => setArgsText(event.target.value)}
              placeholder={provider === 'custom' ? '--flag\nvalue' : '--max-turns\n8'}
            />
          </label>
        )}

        <label className="field">
          <span className="field-label">说明 / DESCRIPTION</span>
          <input
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="它擅长做什么？例如：负责实现功能，完成后写清改动。"
          />
        </label>

        {provider !== 'demo' && (
          <label className={`check-row ${autoApprove ? 'warn' : ''}`}>
            <input type="checkbox" checked={autoApprove} onChange={(event) => setAutoApprove(event.target.checked)} />
            <span className="check-box" />
            <span>
              <ShieldAlert size={13} /> 自动批准工具调用（跳过 CLI 权限确认）
              <small>
                开启后会向 CLI 传入跳过权限的参数，Agent 可以在项目目录里直接改文件、执行命令。请只在你信任的项目里开启。
              </small>
            </span>
          </label>
        )}

        {provider === 'demo' && (
          <div className="form-hint">
            <Bot size={14} /> Demo Agent 不调用任何模型，只会在本地模拟一次执行，适合第一次体验 Issue → Run → 评论 → 待验收的流程。
          </div>
        )}
      </form>
    </Modal>
  );
}
