import { useState } from 'react';
import { Save, Terminal } from 'lucide-react';
import { parseLines } from '../lib/format';
import type { CustomRuntime } from '../lib/types';
import { Modal } from './Modal';

export interface CustomRuntimeModalProps {
  runtime?: CustomRuntime | null;
  onClose: () => void;
  onSubmit: (input: { name: string; command: string; args: string[]; description: string }) => Promise<void>;
}

export function CustomRuntimeModal({ runtime, onClose, onSubmit }: CustomRuntimeModalProps) {
  const editing = Boolean(runtime);
  const [name, setName] = useState(runtime?.name ?? '');
  const [command, setCommand] = useState(runtime?.command ?? '');
  const [argsText, setArgsText] = useState((runtime?.args ?? []).join('\n'));
  const [description, setDescription] = useState(runtime?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!name.trim()) {
      setError('Please enter a runtime name');
      return;
    }
    if (!command.trim()) {
      setError('Please enter an executable command');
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
      title={editing ? 'Edit Custom Runtime' : 'Add Custom Runtime'}
      eyebrow="MANUAL RUNTIME / NOT AUTO-DETECTED"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? 'Saving…' : editing ? 'Save Changes' : 'Add Runtime'}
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
          <span className="field-label">Name</span>
          <input
            className="input input-lg"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. My Local Agent"
          />
        </label>

        <label className="field">
          <span className="field-label">Command</span>
          <input
            className="input input-lg mono-input"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            placeholder="/usr/local/bin/my-agent or a command on PATH"
          />
          <span className="field-note">
            Litecode starts this executable in the project directory and sends the task prompt on stdin. This runtime is
            manual: it is not auto-detected and has no automatic version check.
          </span>
        </label>

        <label className="field">
          <span className="field-label">Extra Args (one per line)</span>
          <textarea
            className="textarea mono-input"
            rows={3}
            value={argsText}
            onChange={(event) => setArgsText(event.target.value)}
            placeholder="--flag&#10;value"
          />
        </label>

        <label className="field">
          <span className="field-label">Description</span>
          <input
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is this runtime for?"
          />
        </label>

        <div className="custom-runtime-note">
          <Terminal size={14} />
          <span>You can assign this runtime to any Agent once it is saved.</span>
        </div>
      </form>
    </Modal>
  );
}
