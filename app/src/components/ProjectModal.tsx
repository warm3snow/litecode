import { useState } from 'react';
import { FolderOpen, GitBranch, Save } from 'lucide-react';
import { pickDirectory } from '../lib/daemon';
import { useI18n } from '../lib/i18n';
import type { Project } from '../lib/types';
import { Modal } from './Modal';

interface ProjectModalProps {
  project?: Project | null;
  onClose: () => void;
  onSubmit: (input: { name: string; key: string; description: string; repo_path: string; git_enabled: boolean }) => Promise<void>;
}

export function ProjectModal({ project, onClose, onSubmit }: ProjectModalProps) {
  const { t } = useI18n();
  const editing = Boolean(project);
  const [name, setName] = useState(project?.name ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [repoPath, setRepoPath] = useState(project?.repo_path ?? '');
  const [gitEnabled, setGitEnabled] = useState(project?.git_enabled ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const browse = async () => {
    try {
      const dir = await pickDirectory();
      if (dir) setRepoPath(dir);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const submit = async () => {
    if (!name.trim()) {
      setError(t('Please enter a project name'));
      return;
    }
    if (editing && !key.trim()) {
      setError(t('Please enter a project key'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        name: name.trim(),
        key: key.trim().toUpperCase(),
        description: description.trim(),
        repo_path: repoPath.trim(),
        git_enabled: gitEnabled,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? t('Edit Project') : t('New Project')}
      eyebrow={editing ? t('EDIT PROJECT') : t('NEW PROJECT / A NEW WORKSPACE')}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            {t('Cancel')}
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? t('Saving…') : editing ? t('Save Changes') : t('Create Project')}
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
              placeholder={t('e.g. Personal Website')}
            />
          </label>
          <label className="field key-field">
            <span className="field-label">{t('Key')}</span>
            <input
              className="input input-lg mono-input"
              value={key}
              maxLength={6}
              onChange={(event) => setKey(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder={editing ? 'LITE' : t('Auto-generated')}
            />
          </label>
        </div>
        <div className="field-note">
          {t('2–6 uppercase letters or digits used as the task identifier prefix (e.g. LITE-12). Leave empty to generate it from the name.')}
        </div>

        <label className="field">
          <span className="field-label">{t('Description')}</span>
          <textarea
            className="textarea"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('What is this project about?')}
          />
        </label>

        <label className="field">
          <span className="field-label">{t('Workspace')}</span>
          <div className="input-with-btn">
            <input
              className="input mono-input"
              value={repoPath}
              onChange={(event) => setRepoPath(event.target.value)}
              placeholder={t('Leave empty to use the default workspace')}
            />
            <button className="btn ghost" onClick={() => void browse()} type="button">
              <FolderOpen size={14} /> {t('Browse')}
            </button>
          </div>
        </label>
        <div className="field-note">
          {t('Agents run tasks and read/write files in this workspace. Choose an existing folder, or leave empty to auto-create ~/.litecode/workspaces/<project-id>.')}
        </div>

        <label className="check-row">
          <input type="checkbox" checked={gitEnabled} onChange={(event) => setGitEnabled(event.target.checked)} />
          <span className="check-box" />
          <span>
            <GitBranch size={13} /> {t('Enable Git')}
            <small>
              {t('Best for code and docs projects; not recommended for images or videos. Existing Git repos still work.')}
            </small>
          </span>
        </label>
      </form>
    </Modal>
  );
}
