import { useState } from 'react';
import { Bot, Play, Sparkles } from 'lucide-react';
import { ISSUE_PRIORITIES, ISSUE_STATUS_META, ISSUE_STATUS_ORDER, PRIORITY_META } from '../lib/format';
import type { Agent, IssueStatus, Project } from '../lib/types';
import { Modal } from './Modal';

interface IssueModalProps {
  projects: Project[];
  agents: Agent[];
  defaultProjectId: string | null;
  defaultStatus: IssueStatus;
  onClose: () => void;
  onSubmit: (input: {
    project_id: string;
    title: string;
    description: string;
    status: IssueStatus;
    priority: string;
    assignee_agent_id: string | null;
    auto_start: boolean;
  }) => Promise<void>;
}

export function IssueModal({
  projects,
  agents,
  defaultProjectId,
  defaultStatus,
  onClose,
  onSubmit,
}: IssueModalProps) {
  const [projectId, setProjectId] = useState(defaultProjectId || projects[0]?.id || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<IssueStatus>(defaultStatus);
  const [priority, setPriority] = useState('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [autoStart, setAutoStart] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const canAutoStart = Boolean(assigneeId) && (status === 'todo' || status === 'in_progress');

  const submit = async () => {
    if (!title.trim()) {
      setError('请填写 Issue 标题');
      return;
    }
    if (!projectId) {
      setError('请选择项目');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        project_id: projectId,
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        assignee_agent_id: assigneeId || null,
        auto_start: autoStart,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="新建 Issue"
      eyebrow="NEW ISSUE / 记下一件事"
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            取消
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Sparkles size={15} /> {saving ? '创建中…' : '创建 Issue'}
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
          <span className="field-label">标题 / TITLE</span>
          <input
            className="input input-lg"
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例如：给登录页加上记住我选项"
          />
        </label>

        <label className="field">
          <span className="field-label">描述 / DESCRIPTION</span>
          <textarea
            className="textarea"
            rows={5}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="背景、验收标准、相关文件或约束。写得越清楚，Agent 做得越准。支持 Markdown。"
          />
        </label>

        <div className="form-row three">
          <label className="field">
            <span className="field-label">项目 / PROJECT</span>
            <select className="select" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key} · {project.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">状态 / STATUS</span>
            <select className="select" value={status} onChange={(event) => setStatus(event.target.value as IssueStatus)}>
              {ISSUE_STATUS_ORDER.map((item) => (
                <option key={item} value={item}>
                  {ISSUE_STATUS_META[item].label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">优先级 / PRIORITY</span>
            <select className="select" value={priority} onChange={(event) => setPriority(event.target.value)}>
              {ISSUE_PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {PRIORITY_META[item].label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="field">
          <span className="field-label">指派给 / ASSIGNEE</span>
          <select className="select" value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            <option value="">暂不指派</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} · {agent.provider}
              </option>
            ))}
          </select>
        </label>

        {agents.length === 0 && (
          <div className="form-hint">
            <Bot size={14} /> 还没有 Agent。创建后可以到「Agent」页添加，再把 Issue 指派给它。
          </div>
        )}

        <label className={`check-row ${canAutoStart ? '' : 'disabled'}`}>
          <input
            type="checkbox"
            checked={autoStart && canAutoStart}
            disabled={!canAutoStart}
            onChange={(event) => setAutoStart(event.target.checked)}
          />
          <span className="check-box" />
          <span>
            <Play size={13} /> 创建后立即让 Agent 开始
            <small>
              {canAutoStart
                ? 'Issue 会进入「进行中」，Agent 完成后自动回到「待验收」'
                : '需要指派 Agent，且状态为「待办」或「进行中」'}
            </small>
          </span>
        </label>
      </form>
    </Modal>
  );
}
