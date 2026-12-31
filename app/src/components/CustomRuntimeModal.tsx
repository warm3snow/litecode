import { useState } from 'react';
import { Save, Terminal } from 'lucide-react';
import { parseLines } from '../lib/format';
import { useI18n } from '../lib/i18n';
import type { CustomRuntime } from '../lib/types';
import { Modal } from './Modal';

export interface CustomRuntimeModalProps {
  runtime?: CustomRuntime | null;
  onClose: () => void;
  onSubmit: (input: { name: string; command: string; args: string[]; description: string }) => Promise<void>;
}

export function CustomRuntimeModal({ runtime, onClose, onSubmit }: CustomRuntimeModalProps) {
  const { t } = useI18n();
  const editing = Boolean(runtime);
  const [name, setName] = useState(runtime?.name ?? '');
  const [command, setCommand] = useState(runtime?.command ?? '');
  const [argsText, setArgsText] = useState((runtime?.args ?? []).join('\n'));
  const [description, setDescription] = useState(runtime?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!name.trim()) {
      setError(t('Please enter a runtime name'));
      return;
    }
    if (!command.trim()) {
      setError(t('Please enter an executable command'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        name: name.trim(),
        command: command.trim(),
        args: parseLines(argsText),
        description: description.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? t('Edit Custom Runtime') : t('Add Custom Runtime')}
      eyebrow={t('MANUAL RUNTIME / NOT AUTO-DETECTED')}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            {t('Cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? t('Saving…') : editing ? t('Save Changes') : t('Add Runtime')}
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
            placeholder={t('e.g. My Local Agent')}
          />
        </label>

        <label className="field">
          <span className="field-label">{t('Command')}</span>
          <input
            className="input input-lg mono-input"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            placeholder={t('/usr/local/bin/my-agent or a command on PATH')}
          />
          <span className="field-note">
            {t('Litecode starts this executable in the project directory and sends the task prompt on stdin. This runtime is manual: it is not auto-detected and has no automatic version check.')}
          </span>
        </label>

        <label className="field">
          <span className="field-label">{t('Extra Args (one per line)')}</span>
          <textarea
            className="textarea mono-input"
            rows={3}
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
            placeholder="--flag&#10;value"
          />
        </label>

        <label className="field">
          <span className="field-label">{t('Description')}</span>
          <input
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('What is this runtime for?')}
          />
        </label>

        <div className="custom-runtime-note">
          <Terminal size={14} />
          <span>{t('You can assign this runtime to any Agent once it is saved.')}</span>
        </div>
      </form>
    </Modal>
  );
}
