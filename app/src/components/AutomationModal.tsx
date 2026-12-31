import { useState } from 'react';
import { CalendarClock, Save } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { INBOX_PROJECT_ID } from '../lib/format';
import type { Agent, Automation, AutomationScheduleType, Project } from '../lib/types';
import { Modal } from './Modal';

interface AutomationModalProps {
  automation?: Automation | null;
  projects: Project[];
  agents: Agent[];
  defaultAgent: Agent | null;
  onClose: () => void;
  onSubmit: (input: {
    name: string;
    prompt: string;
    schedule_type: AutomationScheduleType;
    schedule_value: string;
    project_id?: string;
    agent_id: string | null;
    enabled: boolean;
  }) => Promise<void>;
}

type IntervalUnit = 'minutes' | 'hours' | 'days';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function initialInterval(msValue: string): { amount: string; unit: IntervalUnit } {
  const ms = Number(msValue);
  if (!Number.isFinite(ms) || ms <= 0) return { amount: '1', unit: 'days' };
  if (ms % 86_400_000 === 0) return { amount: String(ms / 86_400_000), unit: 'days' };
  if (ms % 3_600_000 === 0) return { amount: String(ms / 3_600_000), unit: 'hours' };
  return { amount: String(Math.max(1, Math.round(ms / 60_000))), unit: 'minutes' };
}

export function AutomationModal({
  automation,
  projects,
  agents,
  defaultAgent,
  onClose,
  onSubmit,
}: AutomationModalProps) {
  const { t } = useI18n();
  const editing = Boolean(automation);
  const [name, setName] = useState(automation?.name ?? '');
  const [prompt, setPrompt] = useState(automation?.prompt ?? '');
  const [scheduleType, setScheduleType] = useState<AutomationScheduleType>(automation?.schedule_type ?? 'cron');
  const [cronValue, setCronValue] = useState(
    automation?.schedule_type === 'cron' ? automation.schedule_value : '0 9 * * *',
  );
  const [interval, setInterval] = useState(() =>
    initialInterval(automation?.schedule_type === 'interval' ? automation.schedule_value : '86400000'),
  );
  const [onceValue, setOnceValue] = useState(() => {
    if (automation?.schedule_type === 'once') return toLocalInput(automation.schedule_value);
    const next = new Date(Date.now() + 60 * 60 * 1000);
    return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
  });
  const [projectId, setProjectId] = useState(
    automation?.project_id && automation.project_id !== INBOX_PROJECT_ID ? automation.project_id : '',
  );
  const [agentId, setAgentId] = useState(automation?.agent_id ?? '');
  const [enabled, setEnabled] = useState(automation?.enabled ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!name.trim()) {
      setError(t('Please enter an automation name'));
      return;
    }
    if (!prompt.trim()) {
      setError(t('Please enter the task prompt'));
      return;
    }
    let scheduleValue = '';
    if (scheduleType === 'cron') {
      scheduleValue = cronValue.trim();
      if (!scheduleValue) {
        setError(t('Please enter a cron expression'));
        return;
      }
    } else if (scheduleType === 'interval') {
      const amount = Number(interval.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        setError(t('Please enter a valid interval'));
        return;
      }
      const unitMs = interval.unit === 'days' ? 86_400_000 : interval.unit === 'hours' ? 3_600_000 : 60_000;
      scheduleValue = String(Math.round(amount * unitMs));
    } else {
      const date = new Date(onceValue);
      if (!onceValue || Number.isNaN(date.getTime())) {
        setError(t('Please choose a valid date and time'));
        return;
      }
      scheduleValue = date.toISOString();
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        name: name.trim(),
        prompt: prompt.trim(),
        schedule_type: scheduleType,
        schedule_value: scheduleValue,
        project_id: projectId || undefined,
        agent_id: agentId || null,
        enabled,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? t('Edit automation') : t('New automation')}
      eyebrow={editing ? t('EDIT AUTOMATION') : t('NEW AUTOMATION')}
      onClose={onClose}
      width={640}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            {t('Cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? t('Saving…') : editing ? t('Save Changes') : t('Create automation')}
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

        <label className="field">
          <span className="field-label">{t('Name')}</span>
          <input
            className="input input-lg"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('e.g. Daily article')}
          />
        </label>

        <div className="form-row">
          <label className="field grow">
            <span className="field-label">{t('Schedule')}</span>
            <select
              className="select input-lg"
              value={scheduleType}
              onChange={(event) => setScheduleType(event.target.value as AutomationScheduleType)}
            >
              <option value="cron">{t('Cron schedule')}</option>
              <option value="interval">{t('Fixed interval')}</option>
              <option value="once">{t('One time')}</option>
            </select>
          </label>
          <div className="field grow">
            {scheduleType === 'cron' && (
              <>
                <span className="field-label">{t('Cron expression')}</span>
                <input
                  className="input input-lg mono-input"
                  value={cronValue}
                  onChange={(event) => setCronValue(event.target.value)}
                  placeholder="0 9 * * *"
                />
                <span className="field-note">{t('5 fields: minute hour day month weekday, in local time')}</span>
              </>
            )}
            {scheduleType === 'interval' && (
              <>
                <span className="field-label">{t('Every')}</span>
                <div className="input-with-btn">
                  <input
                    className="input input-lg"
                    type="number"
                    min={1}
                    value={interval.amount}
                    onChange={(event) => setInterval((prev) => ({ ...prev, amount: event.target.value }))}
                  />
                  <select
                    className="select input-lg"
                    value={interval.unit}
                    onChange={(event) =>
                      setInterval((prev) => ({ ...prev, unit: event.target.value as IntervalUnit }))
                    }
                  >
                    <option value="minutes">{t('Minutes')}</option>
                    <option value="hours">{t('Hours')}</option>
                    <option value="days">{t('Days')}</option>
                  </select>
                </div>
              </>
            )}
            {scheduleType === 'once' && (
              <>
                <span className="field-label">{t('Run at')}</span>
                <input
                  className="input input-lg"
                  type="datetime-local"
                  value={onceValue}
                  onChange={(event) => setOnceValue(event.target.value)}
                />
                <span className="field-note">{t('The automation pauses itself after this run')}</span>
              </>
            )}
          </div>
        </div>

        <div className="form-row">
          <label className="field grow">
            <span className="field-label">{t('Project')}</span>
            <select
              className="select input-lg"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">{t('Inbox (default)')}</option>
              {projects
                .filter((project) => project.id !== INBOX_PROJECT_ID)
                .map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field grow">
            <span className="field-label">{t('Agent')}</span>
            <select className="select input-lg" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">
                {t('Default Agent (auto)')}
                {defaultAgent ? ` · ${defaultAgent.name}` : ''}
              </option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
            <span className="field-note">{t('Automations use the default Agent unless one is chosen here')}</span>
          </label>
        </div>

        <label className="field">
          <span className="field-label">{t('Task prompt')}</span>
          <textarea
            className="textarea"
            rows={6}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={t('Describe the task the Agent should do each time the automation runs. Markdown supported.')}
          />
          <span className="field-note">
            {t('Each run creates a task in the project and starts the Agent automatically.')}
          </span>
        </label>

        <label className={`check-row ${enabled ? '' : 'disabled'}`}>
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <span className="check-box" />
          <span>
            <CalendarClock size={13} /> {t('Enabled')}
            <small>{t('Pause it any time from the automation list; the schedule is kept.')}</small>
          </span>
        </label>
      </form>
    </Modal>
  );
}
