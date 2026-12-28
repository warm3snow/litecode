import { useMemo, useState } from 'react';
import { Check, ChevronDown, Cpu, Save, Settings2, ShieldAlert, Sparkles } from 'lucide-react';
import { parseLines, PROVIDER_LABEL, truncateMiddle } from '../lib/format';
import type { Agent, LocalSkill, ProviderDetection, Skill } from '../lib/types';
import { Modal } from './Modal';
import { SkillPickerList } from './SkillPicker';
import { SkillsModal } from './SkillsModal';

interface AgentModalProps {
  agent?: Agent | null;
  providers: ProviderDetection[];
  skills: Skill[];
  onClose: () => void;
  onSubmit: (input: {
    name: string;
    provider: string;
    model: string;
    command: string;
    args: string[];
    description: string;
    auto_approve: boolean;
    skill_ids: string[];
  }) => Promise<void>;
  onCreateSkill: (input: { name: string; description: string; content: string }) => Promise<void>;
  onUpdateSkill: (id: string, input: { name: string; description: string; content: string }) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
  onLoadLocalSkills: () => Promise<LocalSkill[]>;
  onImportSkill: (sourcePath: string) => Promise<void>;
}

export function AgentModal({
  agent,
  providers,
  skills,
  onClose,
  onSubmit,
  onCreateSkill,
  onUpdateSkill,
  onDeleteSkill,
  onLoadLocalSkills,
  onImportSkill,
}: AgentModalProps) {
  const editing = Boolean(agent);
  const defaultProvider = agent?.provider ?? providers.find((p) => p.installed)?.id ?? providers[0]?.id ?? 'claude';
  const [name, setName] = useState(agent?.name ?? '');
  const [provider, setProvider] = useState<string>(defaultProvider);
  const [model, setModel] = useState(agent?.model ?? '');
  const [command, setCommand] = useState(agent?.command ?? '');
  const [argsText, setArgsText] = useState((agent?.args ?? []).join('\n'));
  const [description, setDescription] = useState(agent?.description ?? '');
  const [autoApprove, setAutoApprove] = useState(agent?.auto_approve ?? false);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(
    () => new Set((agent?.skills ?? []).map((skill) => skill.id)),
  );
  const [runtimeExpanded, setRuntimeExpanded] = useState(false);
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const [skillsManagerOpen, setSkillsManagerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const selected = useMemo(() => providers.find((p) => p.id === provider), [providers, provider]);
  const providerOptions = useMemo(() => {
    return [...providers].sort((a, b) => Number(b.installed) - Number(a.installed));
  }, [providers]);

  const submit = async () => {
    if (!name.trim()) {
      setError('Please enter an Agent name');
      return;
    }
    if (provider === 'custom' && !command.trim()) {
      setError('Custom command requires an executable');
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
        skill_ids: [...selectedSkillIds],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      title={editing ? 'Edit Agent' : 'New Agent'}
      eyebrow={editing ? 'EDIT AGENT' : 'NEW AGENT / NAME YOUR AGENT RUNTIME'}
      onClose={onClose}
      width={660}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Agent'}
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
            <span className="field-label">Name</span>
            <input
              className="input input-lg"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Builder, Reviewer"
            />
          </label>
          <label className="field grow">
            <span className="field-label">Model (optional)</span>
            <input
              className="input input-lg mono-input"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="Leave empty to use the Agent Runtime default"
              list="agent-model-options"
            />
            <datalist id="agent-model-options">
              {(selected?.models ?? []).map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
        </div>

        <div className="field dependency-section">
          <span className="field-label">Dependencies</span>
          <div className="dependency-list">
            <div className={`dependency-item ${runtimeExpanded ? 'open' : ''}`}>
              <button
                className="dependency-trigger"
                onClick={() => setRuntimeExpanded((value) => !value)}
                aria-expanded={runtimeExpanded}
                type="button"
              >
                <span className="dependency-icon">
                  <Cpu size={15} />
                </span>
                <span className="dependency-main">
                  <span className="dependency-title">Agent Runtime</span>
                  <span className="dependency-summary">
                    <span className={`status-dot ${selected?.installed ? 'online' : 'offline'}`} />
                    {PROVIDER_LABEL[provider as keyof typeof PROVIDER_LABEL] ?? selected?.displayName ?? provider}
                    {selected && (
                      <>
                        {' · '}
                        {selected.installed ? (selected.version ? `v${selected.version}` : 'Configurable') : 'Not installed'}
                      </>
                    )}
                  </span>
                </span>
                <ChevronDown size={15} className={`dependency-chevron ${runtimeExpanded ? 'open' : ''}`} />
              </button>
              {runtimeExpanded && (
                <div className="dependency-body">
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
                            {item.installed ? (item.version ? `v${item.version}` : 'Configurable') : 'Not installed'}
                          </span>
                          {active && <Check size={14} className="provider-option-check" />}
                        </button>
                      );
                    })}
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
                      <span className="field-label">Command</span>
                      <input
                        className="input mono-input"
                        value={command}
                        onChange={(event) => setCommand(event.target.value)}
                        placeholder="/usr/local/bin/my-agent or a script path"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>

            <div className={`dependency-item ${skillsExpanded ? 'open' : ''}`}>
              <div className="dependency-trigger-row">
                <button
                  className="dependency-trigger"
                  onClick={() => setSkillsExpanded((value) => !value)}
                  aria-expanded={skillsExpanded}
                  type="button"
                >
                  <span className="dependency-icon">
                    <Sparkles size={15} />
                  </span>
                  <span className="dependency-main">
                    <span className="dependency-title">Skills</span>
                    <span className="dependency-summary">
                      {selectedSkillIds.size > 0 ? `${selectedSkillIds.size} Skill${selectedSkillIds.size === 1 ? '' : 's'} bound` : 'No Skills bound'}
                    </span>
                  </span>
                  <ChevronDown size={15} className={`dependency-chevron ${skillsExpanded ? 'open' : ''}`} />
                </button>
                <button
                  className="text-btn dependency-manage"
                  onClick={() => setSkillsManagerOpen(true)}
                  title="Manage Skills library"
                  type="button"
                >
                  <Settings2 size={13} /> Manage
                </button>
              </div>
              {skillsExpanded && (
                <div className="dependency-body">
                  <SkillPickerList
                    skills={skills}
                    selectedIds={selectedSkillIds}
                    onToggle={(skill) => {
                      setSelectedSkillIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(skill.id)) next.delete(skill.id);
                        else next.add(skill.id);
                        return next;
                      });
                    }}
                    emptyMessage="No Skills yet. Click Manage to create one or import from ~/.agents/skills."
                  />
                </div>
              )}
            </div>
          </div>
          <span className="field-note">
            Agent Runtime provides the execution environment; Skills provide reusable workflow instructions. Bound Skills are passed to the Agent at runtime with their descriptions and local SKILL.md paths.
          </span>
        </div>

        <label className="field">
          <span className="field-label">Extra Args (one per line)</span>
          <textarea
            className="textarea mono-input"
            rows={provider === 'custom' ? 4 : 2}
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
            placeholder={provider === 'custom' ? '--flag\nvalue' : '--max-turns\n8'}
          />
        </label>

        <label className="field">
          <span className="field-label">Description</span>
          <input
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is it good at? e.g. Implements features and summarizes changes."
          />
        </label>

        <label className={`check-row ${autoApprove ? 'warn' : ''}`}>
          <input type="checkbox" checked={autoApprove} onChange={(event) => setAutoApprove(event.target.checked)} />
          <span className="check-box" />
          <span>
            <ShieldAlert size={13} /> Auto-approve tool calls (skip Agent Runtime permission prompts)
            <small>
              Passes skip-permission flags to the Agent Runtime so it can edit files and run commands in the project directory. Only enable this for projects you trust.
            </small>
          </span>
        </label>
      </form>
    </Modal>
    {skillsManagerOpen && (
      <SkillsModal
        skills={skills}
        onClose={() => setSkillsManagerOpen(false)}
        onCreate={onCreateSkill}
        onUpdate={onUpdateSkill}
        onDelete={onDeleteSkill}
        onLoadLocal={onLoadLocalSkills}
        onImport={onImportSkill}
      />
    )}
    </>
  );
}
