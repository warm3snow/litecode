import { useState } from 'react';
import { FolderOpen, Save } from 'lucide-react';
import { pickDirectory } from '../lib/daemon';
import type { Project } from '../lib/types';
import { Modal } from './Modal';

interface ProjectModalProps {
  project?: Project | null;
  onClose: () => void;
  onSubmit: (input: { name: string; key: string; description: string; repo_path: string }) => Promise<void>;
}

export function ProjectModal({ project, onClose, onSubmit }: ProjectModalProps) {
  const editing = Boolean(project);
  const [name, setName] = useState(project?.name ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [repoPath, setRepoPath] = useState(project?.repo_path ?? '');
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
      setError('请填写项目名称');
      return;
    }
    if (editing && !key.trim()) {
      setError('请填写项目标识');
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
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? '编辑项目' : '新建项目'}
      eyebrow={editing ? 'EDIT PROJECT' : 'NEW PROJECT / 一个新的工作空间'}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            取消
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Save size={15} /> {saving ? '保存中…' : editing ? '保存修改' : '创建项目'}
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
              placeholder="例如：个人博客"
            />
          </label>
          <label className="field key-field">
            <span className="field-label">标识 / KEY</span>
            <input
              className="input input-lg mono-input"
              value={key}
              maxLength={6}
              onChange={(event) => setKey(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder={editing ? 'LITE' : '自动生成'}
            />
          </label>
        </div>
        <div className="field-note">2-6 位大写字母或数字，用于 Issue 编号前缀（如 LITE-12）。留空会根据名称自动生成。</div>

        <label className="field">
          <span className="field-label">描述 / DESCRIPTION</span>
          <textarea
            className="textarea"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="这个项目是做什么的？"
          />
        </label>

        <label className="field">
          <span className="field-label">代码目录 / REPOSITORY PATH</span>
          <div className="input-with-btn">
            <input
              className="input mono-input"
              value={repoPath}
              onChange={(event) => setRepoPath(event.target.value)}
              placeholder="留空则使用 Litecode 内部工作区"
            />
            <button className="btn ghost" onClick={() => void browse()} type="button">
              <FolderOpen size={14} /> 选择
            </button>
          </div>
        </label>
        <div className="field-note">
          Agent 会在这个目录里执行命令、读写代码。填写后请确保目录存在；留空时使用 ~/.litecode/workspaces/&lt;项目 ID&gt;。
        </div>
      </form>
    </Modal>
  );
}
