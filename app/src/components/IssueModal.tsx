import { useState } from 'react';
import { Bot, Play, Sparkles } from 'lucide-react';
import {
  ISSUE_CREATE_STATUSES,
  ISSUE_PRIORITIES,
  ISSUE_STATUS_META,
  PRIORITY_META,
  type IssueCreateStatus,
} from '../lib/format';
import type { Agent, Project } from '../lib/types';
import { Modal } from './Modal';

interface IssueModalProps {
  projects: Project[];
  agents: Agent[];
  defaultProjectId: string | null;
  defaultStatus: IssueCreateStatus;
  onClose: () => void;
  onSubmit: (input: {
    project_id: string;
    title: string;
    description: string;
    status: IssueCreateStatus;
    priority: string;
    assignee_agent_id: string | null;
    auto_start: boolean;
    auto_run: boolean;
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
  const [status, setStatus] = useState<IssueCreateStatus>(defaultStatus);
  const [priority, setPriority] = useState('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [autoRun, setAutoRun] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const canAutoStart = Boolean(assigneeId) && status === 'todo';

  const submit = async () => {
    if (!title.trim()) {
      setError('Please enter a task title');
      return;
    }
    if (!projectId) {
      setError('Please select a project');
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
        auto_start: autoRun && canAutoStart,
        auto_run: autoRun,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="New Task"
      eyebrow="NEW TASK / CAPTURE SOMETHING TO DO"
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn ghost" onClick={onClose} type="button" disabled={saving}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void submit()} type="button" disabled={saving}>
            <Sparkles size={15} /> {saving ? 'Creating…' : 'Create Task'}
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
          <span className="field-label">Title</span>
          <input
            className="input input-lg"
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Add a Remember Me option to the login page"
          />
        </label>

        <label className="field">
          <span className="field-label">Description</span>
          <textarea
            className="textarea"
            rows={5}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Context, acceptance criteria, relevant files or constraints. The clearer the brief, the better the result. Markdown supported."
          />
        </label>

        <div className="form-row three">
          <label className="field">
            <span className="field-label">Project</span>
            <select className="select" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key} · {project.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Status</span>
            <select
              className="select"
              value={status}
              onChange={(event) => setStatus(event.target.value as IssueCreateStatus)}
            >
              {ISSUE_CREATE_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {ISSUE_STATUS_META[item].label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Priority</span>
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
          <span className="field-label">Assignee</span>
          <select className="select" value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            <option value="">Unassigned</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} · {agent.provider}
              </option>
            ))}
          </select>
        </label>

        {agents.length === 0 && (
          <div className="form-hint">
            <Bot size={14} /> No Agents yet. Create one on the Agent page, then assign tasks to it.
          </div>
        )}

        <label className="check-row">
          <input
            type="checkbox"
            checked={autoRun}
            onChange={(event) => setAutoRun(event.target.checked)}
          />
          <span className="check-box" />
          <span>
            <Play size={13} /> Auto-run this task
            <small>
              {autoRun
                ? canAutoStart
                  ? 'The Agent starts immediately after creating, and again after Request Changes, Reopen, or moving this task to To Do — no need to click Start Agent each stage.'
                  : !assigneeId
                    ? 'Auto-run is saved on this task. Assign an Agent and move it to To Do and it will start automatically.'
                    : 'Auto-run is saved on this task. It starts automatically once the task is in To Do.'
                : 'The Agent waits for you to click Start Agent each time.'}
            </small>
          </span>
        </label>
      </form>
    </Modal>
  );
}
