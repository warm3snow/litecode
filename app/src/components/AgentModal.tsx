import { useMemo, useState } from 'react';
import { Check, ChevronDown, Cpu, Save, Settings2, ShieldAlert, Sparkles, Star } from 'lucide-react';
import { parseLines, PROVIDER_LABEL, truncateMiddle } from '../lib/format';
import { useI18n } from '../lib/i18n';
import type { Agent, ProviderDetection, Skill } from '../lib/types';
import { Modal } from './Modal';
import { SkillPickerList } from './SkillPicker';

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
    is_default: boolean;
    skill_ids: string[];
  }) => Promise<void>;
  onManageSkills: () => void;
}

export function AgentModal({
  agent,
  providers,
  skills,
  onClose,
  onSubmit,
  onManageSkills,
}: AgentModalProps) {
  const { t } = useI18n();
  const editing = Boolean(agent);
  const defaultProvider =
    agent?.provider ??
    providers.find((p) => p.installed && !p.manual)?.id ??
    providers.find((p) => p.id !== 'custom')?.id ??
    'claude';
  const initialModel = agent?.model ?? '';
  const initialProviderModels = providers.find((p) => p.id === defaultProvider)?.models ?? [];
  const [name, setName] = useState(agent?.name ?? '');
  const [provider, setProvider] = useState<string>(defaultProvider);
  const [model, setModel] = useState(initialModel);
  const [customModel, setCustomModel] = useState(initialModel !== '' && !initialProviderModels.includes(initialModel));
  const [command, setCommand] = useState(agent?.command ?? '');
  const [argsText, setArgsText] = useState((agent?.args ?? []).join('\n'));
  const [description, setDescription] = useState(agent?.description ?? '');
  const [autoApprove, setAutoApprove] = useState(agent?.auto_approve ?? false);
  const [isDefault, setIsDefault] = useState(agent?.is_default ?? false);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(
    () => new Set((agent?.skills ?? []).map((skill) => skill.id)),
  );
  const [runtimeExpanded, setRuntimeExpanded] = useState(false);
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const selected = useMemo(() => providers.find((p) => p.id === provider), [providers, provider]);
  const isCustomProvider = provider === 'custom' || provider.startsWith('custom:');
  const providerOptions = useMemo(() => {
    return [...providers].sort((a, b) => {
      if (Boolean(a.manual) !== Boolean(b.manual)) return Number(a.manual) - Number(b.manual);
      return Number(b.installed) - Number(a.installed);
    });
  }, [providers]);

  const submit = async () => {
    if (!name.trim()) {
      setError(t('Please enter an Agent name'));
      return;
    }
    if (provider === 'custom' && !command.trim()) {
      setError(t('Custom command requires an executable'));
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
        is_default: isDefault,
        skill_ids: [...selectedSkillIds],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? t('Edit Agent') : t('New Agent')}
      eyebrow={editing ? t('EDIT AGENT') : t('NEW AGENT / NAME YOUR AGENT RUNTIME')}
      onClose={onClose}
      width={660}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            {t('Cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? t('Saving…') : editing ? t('Save Changes') : t('Create Agent')}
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
            <span className="field-label">{t('Name')}</span>
            <input
              className="input input-lg"
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('e.g. Builder, Reviewer')}
            />
          </label>
          <div className="field grow">
            <span className="field-label">{t('Model')}</span>
            {isCustomProvider ? (
              <div className="model-unavailable">
                {t('Custom runtimes receive model flags through Extra Args below.')}
              </div>
            ) : (
              <>
                <select
                  className="select input-lg mono-input"
                  value={customModel ? '__custom__' : model}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === '__custom__') {
                      setCustomModel(true);
                      setModel('');
                    } else {
                      setCustomModel(false);
                      setModel(value);
                    }
                  }}
                >
                  <option value="">{t('Default (Agent Runtime default)')}</option>
                  {(selected?.models ?? []).map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                  <option value="__custom__">{t('Custom model…')}</option>
                </select>
                {customModel && (
                  <input
                    className="input input-lg mono-input"
                    autoFocus
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder={t('e.g. claude-sonnet-4-5')}
                  />
                )}
                <span className="field-note">
                  {selected?.models.length
                    ? t('{count} common models available for {name}. ', { count: selected.models.length, name: selected.displayName })
                    : ''}
                  {t('Leave on default to use the Agent Runtime own default.')}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="field dependency-section">
          <span className="field-label">{t('Dependencies')}</span>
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
                  <span className="dependency-title">{t('Agent Runtime')}</span>
                  <span className="dependency-summary">
                    <span className={`status-dot ${selected?.installed ? 'online' : 'offline'}`} />
                    {PROVIDER_LABEL[provider as keyof typeof PROVIDER_LABEL] ?? selected?.displayName ?? provider}
                    {selected && (
                      <>
                        {' · '}
                        {selected.installed ? (selected.version ? `v${selected.version}` : t('Configurable')) : t('Not installed')}
                        {!isCustomProvider && ` · ${model || t('default model')}`}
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
                            if (item.id !== provider) {
                              setModel('');
                              setCustomModel(false);
                            }
                          }}
                        >
                          <span className={`status-dot ${item.installed ? 'online' : 'offline'}`} />
                          <span className="provider-option-name">{PROVIDER_LABEL[item.id] ?? item.displayName}</span>
                          <span className="provider-option-meta">
                            {item.installed
                              ? item.version
                                ? `v${item.version}`
                                : item.manual
                                  ? t('Manual')
                                  : t('Configurable')
                              : t('Not installed')}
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
                      <span className="field-label">{t('Command (per Agent)')}</span>
                      <input
                        className="input mono-input"
                        value={command}
                        onChange={(event) => setCommand(event.target.value)}
                        placeholder={t('/usr/local/bin/my-agent or a script path')}
                      />
                      <span className="field-note">
                        {t('Manual option: not auto-detected. Litecode sends the task prompt on stdin and runs it in the project directory.')}
                      </span>
                    </label>
                  )}
                  {provider.startsWith('custom:') && (
                    <div className="model-unavailable">
                      {t('Manually added custom runtime. Edit its command on the Agent Runtime page.')}
                    </div>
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
                    <span className="dependency-title">{t('Skills')}</span>
                    <span className="dependency-summary">
                      {selectedSkillIds.size > 0 ? (selectedSkillIds.size === 1 ? t('{count} Skill bound', { count: selectedSkillIds.size }) : t('{count} Skills bound', { count: selectedSkillIds.size })) : t('No Skills bound')}
                    </span>
                  </span>
                  <ChevronDown size={15} className={`dependency-chevron ${skillsExpanded ? 'open' : ''}`} />
                </button>
                <button
                  className="text-btn dependency-manage"
                  onClick={onManageSkills}
                  title={t('Manage Skills library')}
                  type="button"
                >
                  <Settings2 size={13} /> {t('Manage')}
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
                    emptyMessage={t('No Skills yet. Click Manage to create one or import from ~/.agents/skills.')}
                  />
                </div>
              )}
            </div>
          </div>
          <span className="field-note">
            {t('Agent Runtime provides the execution environment and model; Skills provide reusable workflow instructions. Bound Skills are passed to the Agent at runtime with their descriptions and local SKILL.md paths.')}
          </span>
        </div>

        <label className="field">
          <span className="field-label">{t('Extra Args (one per line)')}</span>
          <textarea
            className="textarea mono-input"
            rows={provider === 'custom' ? 4 : 2}
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
            placeholder={provider === 'custom' ? '--flag\nvalue' : '--max-turns\n8'}
          />
        </label>

        <label className="field">
          <span className="field-label">{t('Description')}</span>
          <input
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('What is it good at? e.g. Implements features and summarizes changes.')}
          />
        </label>

        <label className="check-row">
          <input type="checkbox" checked={isDefault} onChange={(event) => setIsDefault(event.target.checked)} />
          <span className="check-box" />
          <span>
            <Star size={13} /> {t('Default Agent')}
            <small>
              {t('The Assistant and automations use the default Agent. If none is marked, the first Agent is used.')}
            </small>
          </span>
        </label>

        <label className={`check-row ${autoApprove ? 'warn' : ''}`}>
          <input type="checkbox" checked={autoApprove} onChange={(event) => setAutoApprove(event.target.checked)} />
          <span className="check-box" />
          <span>
            <ShieldAlert size={13} /> {t('Auto-approve tool calls (skip Agent Runtime permission prompts)')}
            <small>
              {t('Passes skip-permission flags to the Agent Runtime so it can edit files and run commands in the project directory. Only enable this for projects you trust.')}
            </small>
          </span>
        </label>
      </form>
    </Modal>
  );
}
